import fs from "fs";
import path from "path";
import type { VaultStore } from "../store.js";
import type { AppSettings, WatchedFolder } from "../types.js";
import { isIgnoredDirName, scanFileIntoSession } from "./folderScan.js";
import { addLog } from "../logs.js";
import { sendSSE } from "../routes/sse.js";
import { assertInsideScanRoot, isHosted } from "../hosted.js";

type WatcherHandle = {
  watcher: fs.FSWatcher;
  folderId: string;
  folderPath: string;
  sessionId: string;
  debounce: Map<string, NodeJS.Timeout>;
  /** The "no open review session" notice was logged once already. */
  warnedClosed?: boolean;
};

/** False when any directory between `root` and `file` is on the skip list. */
export function isWatchedPath(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const dirs = rel.split(path.sep).slice(0, -1); // path.relative returns native separators
  return !dirs.some(isIgnoredDirName);
}

/**
 * A regular file (not a symlink) whose real path is still inside `root`.
 * The scan never follows links; the watcher must not either — a link to
 * C:\Users\me\.ssh\id_rsa dropped into a watched folder would be read.
 */
export function isRegularFileInside(root: string, file: string): boolean {
  try {
    if (!fs.lstatSync(file).isFile()) return false;
    const realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(file);
    const rel = path.relative(realRoot, real);
    return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/**
 * In-process recursive folder watchers.
 * Events debounce per file and merge extracts into the active review session.
 */
export class FolderWatcherManager {
  private handles = new Map<string, WatcherHandle>();

  constructor(
    private store: VaultStore,
    private getSettings: () => AppSettings
  ) {}

  listActive(): string[] {
    return [...this.handles.keys()];
  }

  isWatching(folderId: string): boolean {
    return this.handles.has(folderId);
  }

  start(folder: WatchedFolder, sessionId: string): boolean {
    this.stop(folder.id);
    let dir = path.resolve(folder.path);
    if (isHosted()) {
      try { dir = assertInsideScanRoot(dir); }
      catch { return false; }
    }
    if (!fs.existsSync(dir)) {
      addLog("WATCH", `Cannot watch missing path: ${dir}`);
      return false;
    }

    try {
      // recursive supported on Windows & macOS; Linux Node 20+ also often works
      const watcher = fs.watch(dir, { recursive: true }, (event, filename) => {
        if (!filename) return;
        const full = path.join(dir, filename.toString());
        this.queueFile(folder.id, full);
      });
      // A deleted/unmounted watched folder makes the FSWatcher emit 'error';
      // without a listener that exception kills the whole server process.
      watcher.on("error", (err: Error) => {
        addLog("WATCH", `Watcher error on ${dir} (${err.message}) — stopping watch`);
        this.stop(folder.id);
      });

      this.handles.set(folder.id, {
        watcher,
        folderId: folder.id,
        folderPath: dir,
        sessionId,
        debounce: new Map(),
      });

      addLog("WATCH", `Watching ${dir} (session ${sessionId.slice(0, 8)})`);
      return true;
    } catch (e: any) {
      addLog("WATCH", `Failed to watch ${dir}: ${e.message}`);
      return false;
    }
  }

  private queueFile(folderId: string, filePath: string) {
    const handle = this.handles.get(folderId);
    if (!handle) return;

    // ignore dirs / temp writes
    // Hidden files are ignored, except .env* (the whole point of the scan).
    const base = path.basename(filePath);
    if (base.startsWith(".") && !base.startsWith(".env")) return;
    // Same skip list as the one-shot scan: a recursive watch on a project
    // root otherwise rescans node_modules/.git/dist on every npm install.
    if (!isWatchedPath(handle.folderPath, filePath)) return;

    const existing = handle.debounce.get(filePath);
    if (existing) clearTimeout(existing);

    handle.debounce.set(
      filePath,
      setTimeout(async () => {
        handle.debounce.delete(filePath);
        try {
          if (!isRegularFileInside(handle.folderPath, filePath)) return;
          addLog("WATCH", `Change detected: ${path.basename(filePath)}`);
          let merged = await scanFileIntoSession(this.store, this.getSettings(), handle.sessionId, filePath, false);
          if (!merged) {
            // The session this watcher was started for has been applied or
            // discarded. Follow the review session that is open now; without
            // this the watcher stayed "live" in the UI but merged nothing.
            const open = this.store.getActiveScanSession();
            if (open && open.id !== handle.sessionId) {
              handle.sessionId = open.id;
              merged = await scanFileIntoSession(this.store, this.getSettings(), open.id, filePath, false);
            } else if (!handle.warnedClosed) {
              handle.warnedClosed = true;
              addLog("WATCH", `Watcher ${folderId.slice(0, 8)} has no open review session; changes wait for the next scan.`);
            }
          }
          if (merged) {
            handle.warnedClosed = false;
            sendSSE("folders-changed", { action: "watch-merge", session_id: merged.id });
          }
        } catch (e: any) {
          addLog("WATCH", `Rescan failed: ${e.message}`);
        }
      }, 800)
    );
  }

  /** Point watcher at a new review session after rescan */
  retargetSession(folderId: string, sessionId: string) {
    const h = this.handles.get(folderId);
    if (h) h.sessionId = sessionId;
  }

  stop(folderId: string) {
    const h = this.handles.get(folderId);
    if (!h) return;
    try {
      h.watcher.close();
    } catch {
      /* ignore */
    }
    for (const t of h.debounce.values()) clearTimeout(t);
    this.handles.delete(folderId);
    addLog("WATCH", `Stopped watcher ${folderId.slice(0, 8)}`);
  }

  stopAll() {
    for (const id of [...this.handles.keys()]) this.stop(id);
  }

  /** Restore watchers for folders marked watching (attach to latest review session if any) */
  restoreFromStore() {
    const folders = this.store.listWatchedFolders().filter((f) => f.watching);
    for (const f of folders) {
      const sessionId =
        f.last_scan_id ||
        this.store.getActiveScanSession()?.id ||
        this.store.listScanSessions()[0]?.id;
      if (sessionId) this.start(f, sessionId);
    }
  }
}
