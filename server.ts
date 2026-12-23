import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { ensurePortableLayout, findAlternateVaultRoots } from "./server/paths.js";
import { VaultStore } from "./server/store.js";
import { AuditLog } from "./server/audit.js";
import { addLog } from "./server/logs.js";
import { FolderWatcherManager } from "./server/services/folderWatcher.js";
import { getLastActivity } from "./server/auth.js";
import { sendSSE } from "./server/routes/sse.js";
import { createApp } from "./server/app.js";
import { isHosted, loadSettingsKeyFile, parseHostedConfig, validateHostedStartup } from "./server/hosted.js";
import { closeAllRecordDbs } from "./server/db/recordDb.js";
import { writeRuntimeFile, writeRuntimePipe, removeRuntimeFile } from "./server/cli.js";
import { recordCrash } from "./server/diagnostics.js";
import { electronBindsTcp, invokeApp } from "./server/invokeApp.js";
import { listenCommandPipe } from "./server/cliSocket.js";
import { setSseBridge } from "./server/routes/sse.js";
import { stopSpellcheckServices } from "./server/routes/spellcheck.js";
import { vaultCoreReady } from "./server/vaultNative.js";
import os from "os";

function startupConfigFailure(error: unknown): never {
  const message = error instanceof Error ? error.message : "Invalid startup configuration";
  console.error(`IndexArc startup failed: ${message}`);
  process.exit(1);
}

let paths: ReturnType<typeof ensurePortableLayout>;
let store: VaultStore;
try {
  loadSettingsKeyFile();
  if (isHosted()) parseHostedConfig(process.env);
  paths = ensurePortableLayout();
  store = new VaultStore(paths);
} catch (error) {
  startupConfigFailure(error);
}

// Fail closed before mounting any vault or protected routes.
if (isHosted()) {
  try { validateHostedStartup(store); }
  catch (error) { startupConfigFailure(error); }
}
const audit = new AuditLog(paths);
audit.log("server.start", `root=${paths.root}`);
// Egress gate for the shared LanguageTool engine: public API is opt-in.
try {
  process.env.INDEXARC_LT_PUBLIC = store.getSettings().languagetool_enabled ? "1" : "";
} catch {
  process.env.INDEXARC_LT_PUBLIC = "";
}
// Settings secrets: with an OS-keychain key present (packaged builds), wrap
// any legacy plaintext API keys immediately. Without one (dev/standalone),
// say so once — plaintext keys on disk are a known dev-mode limitation.
try {
  if (store.settingsNeedsSecretMigration()) {
    store.saveSettings({});
    addLog("SECURITY", "Settings API keys migrated to OS-keychain-wrapped storage.");
  } else if (!process.env.INDEXARC_SETTINGS_KEY) {
    addLog("SECURITY", "No OS keychain key available — settings API keys remain plaintext at rest (dev/standalone mode).");
  }
} catch {
  /* best-effort */
}
const watchers = new FolderWatcherManager(store, () => store.getSettings());

// Under Electron the server runs in a utilityProcess and talks to the shell
// over parentPort; standalone (`node dist/server.cjs`, tsx) it is undefined.
const parentPort: { postMessage(m: unknown): void; on(ev: "message", cb: (e: { data: any }) => void): void } | undefined =
  (process as any).parentPort;

let shuttingDown = false;
function shutdown(code: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Flush a pending debounced emergency snapshot to the machine-level
  // locations — the user may be quitting to run a reinstall that wipes the
  // install folder.
  try {
    store.flushEmergencySnapshot();
  } catch {
    /* best-effort */
  }
  watchers.stopAll();
  stopSpellcheckServices();
  removeRuntimeFile();
  // Checkpoint the WAL into data/vault.db so the file is self-contained.
  try {
    closeAllRecordDbs();
  } catch {
    /* best-effort */
  }
  process.exit(code);
}

parentPort?.on("message", (e) => {
  if (e?.data?.type === "shutdown") shutdown(0);
});

// Crash handlers. Messages only — a stack can carry absolute paths and
// fragments of request data. An uncaught exception leaves the process in an
// unknown state: flush and exit; the shell restarts the server.
function maybeRecordCrash(source: string, err: any) {
  try {
    if (store.getSettings().crash_reports_enabled) {
      recordCrash(paths.logsDir, { source, message: String(err?.message || err), stack: String(err?.stack || "") });
    }
  } catch {
    /* never let crash logging crash */
  }
}
process.on("unhandledRejection", (reason: any) => {
  addLog("ERROR", `Unhandled rejection: ${reason?.message || String(reason)}`);
  maybeRecordCrash("server:unhandledRejection", reason);
});
process.on("uncaughtException", (err: any) => {
  addLog("ERROR", `Uncaught exception: ${err?.message || String(err)} — restarting server`);
  console.error("[server] uncaught exception:", err?.message || err);
  maybeRecordCrash("server:uncaughtException", err);
  shutdown(1);
});
const { app } = createApp({ paths, store, audit, watchers });

try {
  const native = vaultCoreReady();
  if (native?.roundTrip) addLog("SYSTEM", `vault-core napi ${native.version} ready`);
  else addLog("SYSTEM", "vault-core napi addon was not loaded");
  parentPort?.postMessage({
    type: "napi",
    version: native?.version ?? null,
    roundTrip: Boolean(native?.roundTrip),
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  addLog("SYSTEM", `vault-core napi failed: ${message}`);
  parentPort?.postMessage({ type: "napi", version: null, roundTrip: false, error: message });
}

addLog("SYSTEM", `IndexArc Vault portable root: ${paths.root}`);
addLog("SYSTEM", `Data → ${paths.dataDir} | Config → ${paths.configDir}`);

// Startup census: which folder is actually serving, and how much is in it.
// When the app "comes back empty", this line (plus GET /api/health) tells us
// whether the server is pointed at a fresh/empty folder instead of the real
// vault (dev sandbox vs project folder vs packaged exe folder).
try {
  const locked = store.isLocked();
  const encrypted = store.isEncryptionEnabled();
  let vaultTotal: number | string = "?";
  try {
    vaultTotal = locked ? "locked" : store.stats().total;
  } catch {
    vaultTotal = "unreadable";
  }
  let tabs: number | string = "?";
  try {
    tabs = locked ? "locked" : store.getScratchpad().length;
  } catch {
    tabs = "unreadable";
  }
  addLog("SYSTEM", `Startup census: vault entries=${vaultTotal} scratchpad tabs=${tabs} encrypted=${encrypted} locked=${locked}`);
  if (!locked && vaultTotal === 0) {
    const alts = findAlternateVaultRoots(paths.root).filter((a) => (a.vaultEntries ?? 0) > 0);
    for (const a of alts) {
      addLog("DATA", `Empty vault here, but ${a.vaultEntries} entries exist at ${a.root} — relaunch from that folder/build or restore from Settings → Emergency Plan.`);
    }
    if (!alts.length) {
      // The classic post-reinstall wipe: the install folder was deleted (its
      // data/ went with it), but machine-level emergency snapshots survived.
      const snaps = store.listEmergencySnapshots().filter((s) => s.has_vault || s.has_notes);
      if (snaps.length) {
        addLog("DATA", `Empty vault here. ${snaps.length} emergency snapshot(s) survived (newest: ${snaps[0].created_at}) — restore from Settings → Emergency Plan to get your data back.`);
      }
    }
  }
} catch {
  /* best-effort */
}

// Startup sweep: atomicWrite stages `.<name>.<pid>.tmp` files that a crash
// between write and rename would leave behind — with full vault/note
// payloads. Anything older than 5 minutes is guaranteed stale (a live
// concurrent instance rewrites its staging file within milliseconds).
try {
  const staleCutoff = Date.now() - 5 * 60_000;
  let swept = 0;
  for (const dir of [paths.dataDir, paths.configDir, paths.backupsDir]) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!/^\..+\.\d+\.tmp$/.test(f)) continue;
      try {
        const full = path.join(dir, f);
        if (fs.statSync(full).mtimeMs < staleCutoff) {
          fs.unlinkSync(full);
          swept++;
        }
      } catch {}
    }
  }
  if (swept) addLog("DATA", `Swept ${swept} stale atomic-write temp file(s) holding pre-crash payloads.`);
} catch {
  /* best-effort */
}

// Automatic timestamped backup on every startup (keeps the last 10 copies).
try {
  const backup = store.backupVault(10);
  if (backup) {
    addLog("SYSTEM", `Vault backed up → ${backup}`);
  }
} catch {
  /* backups are best-effort; never block startup */
}

// Emergency snapshot on startup: a self-contained copy of everything, written
// to redundant machine locations that survive uninstall / moved folder.
try {
  const snap = store.createEmergencySnapshot();
  if (snap) {
    addLog("SYSTEM", `Emergency snapshot created → ${snap}`);
  }
} catch {
  /* best-effort */
}

// Integrity check: compare data files against the HMAC manifest. Detects
// accidental corruption/overwrites (bit-rot, crashed editors) — the manifest
// key lives on the same disk, so this is recovery aid, not a security boundary.
try {
  for (const w of store.verifyIntegrity()) {
    addLog("DATA", `Integrity warning: ${w}`);
  }
} catch {
  /* best-effort */
}

// Auto-lock: lock the vault after configured minutes without any API activity.
// Only applies when a master password is set (otherwise there is nothing to
// lock). 0 disables.
const AUTO_LOCK_CHECK_MS = 15_000;
setInterval(() => {
  try {
    const settings = store.getSettings();
    const minutes = Number(settings.auto_lock_minutes) || 0;
    if (minutes <= 0) return;
    if (!store.isEncryptionEnabled()) return; // no password set — nothing to lock
    if (store.isLocked()) return; // already locked
    if (Date.now() - getLastActivity() < minutes * 60_000) return;
    store.lock();
    addLog("SECURITY", `Vault auto-locked after ${minutes} minute(s) of inactivity`);
    sendSSE("vault-changed", { locked: true });
  } catch {
    /* best-effort */
  }
}, AUTO_LOCK_CHECK_MS);

async function startServer() {
  const settings = store.getSettings();
  const PORT = Number(process.env.PORT) || settings.port || 3000;
  const HOST = process.env.HOST || settings.bind_host || "127.0.0.1";

  if (process.env.NODE_ENV !== "production") {
    try {
      const vitePkg = "vite";
      const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch {
      console.log("[server] Running in production static mode.");
    }
  } else {
    const distPath = (process.env.INDEXARC_DIST_DIR && fs.existsSync(path.join(process.env.INDEXARC_DIST_DIR, "index.html")))
      ? process.env.INDEXARC_DIST_DIR
      : fs.existsSync(path.join(__dirname, "index.html"))
      ? __dirname
      : path.join(__dirname, "..", "dist");

    addLog("SYSTEM", `Serving static web assets from ${distPath}`);
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api")) {
        return res.status(404).json({ error: `API route not found: ${req.path}` });
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Always JSON for unknown /api routes (dev + prod). No method/path echo —
  // a prober gets a bare 404 and nothing to fingerprint with.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // JSON error handler: Express 4 rejections wrapped with wrapAsync land here.
  // Returns JSON (never an HTML stack trace with absolute paths). Internal
  // errors get a GENERIC message — detail (which can embed absolute paths and
  // library internals) goes to the server log only.
  app.use(
    (err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
      const status = Number(err?.status || err?.statusCode) || 500;
      if (status >= 500) {
        addLog("ERROR", `${req.method} ${req.path} → ${err?.message || err}`);
        return res.status(500).json({ error: "Internal server error" });
      }
      res.status(status).json({ error: err?.message || "Request failed" });
    }
  );

  // Bind with conflict recovery: another app squatting the preferred port
  // must neither crash us nor (worse) let the shell load the squatter's UI.
  // Walk up to +20 ports, then fall back to an OS-assigned ephemeral port.
  // The ACTUAL port is reported over parentPort to the Electron shell, which also
  // verifies this server's identity before loading it (see /api/ping).
  const listenReady = (server: import("http").Server) => {
    const addr = server.address() as { port: number };
    parentPort?.postMessage({ type: "listening", port: addr.port });
    // Port discovery for the `indexarc` CLI (no secret in it).
    writeRuntimeFile(addr.port, HOST);
    addLog("SYSTEM", `Vault server listening on http://${HOST}:${addr.port}`);
    console.log(`IndexArc Vault → http://${HOST}:${addr.port}`);
    console.log(`Portable root → ${paths.root}`);
    try {
      watchers.restoreFromStore();
    } catch (e: any) {
      addLog("WATCH", `Restore watchers failed: ${e.message}`);
    }
  };

  const listenWithRetry = (port: number, attempt: number): void => {
    const server = app.listen(port, HOST, () => listenReady(server));
    server.on("error", (err: any) => {
      if (err?.code === "EADDRINUSE" && attempt < 20) {
        addLog("SYSTEM", `Port ${port} is already in use — trying ${port + 1}`);
        listenWithRetry(port + 1, attempt + 1);
      } else if (err?.code === "EADDRINUSE") {
        addLog("SYSTEM", "All preferred ports busy — binding to an OS-assigned ephemeral port.");
        const ephemeral = app.listen(0, HOST, () => listenReady(ephemeral));
        ephemeral.on("error", (fatal: any) => {
          console.error("Vault server failed to bind:", fatal);
          process.exit(1);
        });
      } else {
        console.error("Vault server failed to start:", err);
        process.exit(1);
      }
    });
  };

  if (!electronBindsTcp() && parentPort) {
    setSseBridge((event, data) => parentPort?.postMessage({ type: "sse", event, data }));
    parentPort.on("message", (e) => {
      const data = e?.data;
      if (!data || data.type !== "http" || typeof data.id !== "number") return;
      const body = data.body ? Buffer.from(String(data.body), "base64") : Buffer.alloc(0);
      void invokeApp(app, {
        method: String(data.method || "GET"),
        url: String(data.url || "/"),
        headers: (data.headers || {}) as Record<string, string>,
        body,
      }).then((result) => {
        parentPort?.postMessage({
          type: "http-result",
          id: data.id,
          status: result.status,
          headers: result.headers,
          body: result.body.toString("base64"),
        });
      }).catch((error: unknown) => {
        parentPort?.postMessage({
          type: "http-result",
          id: data.id,
          status: 500,
          headers: { "content-type": "application/json" },
          body: Buffer.from(JSON.stringify({ error: error instanceof Error ? error.message : "bridge failed" })).toString("base64"),
        });
      });
    });
    const pipePath = process.platform === "win32"
      ? `\\\\.\\pipe\\indexarc-${process.pid}`
      : path.join(os.tmpdir(), `indexarc-${process.pid}.sock`);
    void listenCommandPipe(pipePath, async (command) => {
      const msg = command as { method?: string; url?: string; headers?: Record<string, string>; body?: string };
      if (!msg.method || !msg.url) return { status: 400, bodyText: JSON.stringify({ error: "bad-frame" }) };
      const result = await invokeApp(app, {
        method: msg.method,
        url: msg.url,
        headers: msg.headers,
        body: Buffer.from(msg.body || ""),
      });
      return { status: result.status, bodyText: result.body.toString("utf8") };
    }).then(() => {
      writeRuntimePipe(pipePath);
      try { watchers.restoreFromStore(); } catch { /* best-effort */ }
      parentPort?.postMessage({ type: "ready" });
      addLog("SYSTEM", "Vault server ready on the in-process bridge (no TCP listener)");
    }).catch((error) => {
      console.error("Vault command pipe failed:", error);
      process.exit(1);
    });
    return;
  }

  listenWithRetry(PORT, 0);
}

process.on("exit", () => {
  watchers.stopAll();
  removeRuntimeFile();
});
// SIGTERM is what `docker stop` sends. Both take the full shutdown path so
// the pending emergency snapshot is flushed and the record DB is closed.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => shutdown(0));
}

void startServer();
