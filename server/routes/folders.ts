import { Router } from "express";
import { randomUUID } from "crypto";
import { addLog } from "../logs.js";
import { scanFolder } from "../services/folderScan.js";
import { saveCandidate } from "../services/vault.js";
import { listDirectory, listFsRoots } from "../services/fsBrowser.js";
import { sendSSE } from "./sse.js";
import { wrapAsync } from "../asyncWrap.js";
import type { AnalyzeCandidate, WatchedFolder } from "../types.js";
import type { RouteContext } from "./types.js";
import { validateBody } from "../request-body.js";
import { BODIES } from "./bodies.js";
import { assertInsideScanRoot, isHosted } from "../hosted.js";

async function registerAndMaybeWatch(
  ctx: RouteContext,
  session: Awaited<ReturnType<typeof scanFolder>>,
  keepWatching: boolean
) {
  const { store, watchers } = ctx;
  const existing = store.listWatchedFolders().find((f) => f.path === session.folder_path);
  const folder: WatchedFolder = existing
    ? {
        ...existing,
        watching: keepWatching,
        last_scan_id: session.id,
        last_scan_at: session.created_at,
      }
    : {
        id: randomUUID(),
        path: session.folder_path,
        watching: keepWatching,
        last_scan_id: session.id,
        last_scan_at: session.created_at,
        created_at: new Date().toISOString(),
      };
  store.upsertWatchedFolder(folder);
  if (keepWatching) watchers.start(folder, session.id);
  else watchers.stop(folder.id);
  return folder;
}

export function foldersRoutes(ctx: RouteContext) {
  const r = Router();
  const { store, watchers } = ctx;

  r.get("/", (_req, res) => {
    res.json({
      folders: store.listWatchedFolders().map((f) => ({
        ...f,
        live: watchers.isWatching(f.id),
      })),
      active_session_id: store.getActiveScanSession()?.id || null,
    });
  });

  r.get("/sessions", (_req, res) => {
    res.json(store.listScanSessions());
  });

  r.get("/sessions/active", (_req, res) => {
    const s = store.getActiveScanSession();
    res.json(s || null);
  });

  r.get("/sessions/:id", (req, res) => {
    const s = store.getScanSession(req.params.id);
    if (!s) return res.status(404).json({ error: "Session not found" });
    res.json(s);
  });

  r.post("/scan", validateBody(BODIES.folders["POST /scan"]), async (req, res) => {
    let folderPath = String(req.body?.path ?? "").trim();
    if (!folderPath) return res.status(400).json({ error: "Folder path is required" });
    const useAi = !!req.body?.use_ai;
    const keepWatching = req.body?.watch !== false;

    if (isHosted()) {
      try { folderPath = assertInsideScanRoot(folderPath); }
      catch (e: any) { return res.status(400).json({ error: e.message }); }
    }

    try {
      const session = await scanFolder(store, store.getSettings(), {
        folderPath,
        useAi,
        watching: keepWatching,
      });
      await registerAndMaybeWatch(ctx, session, keepWatching);
      sendSSE("folders-changed", { action: "scan" });
      res.json(session);
    } catch (e: any) {
      addLog("FOLDER", `Scan error: ${e.message}`);
      res.status(400).json({ error: e.message });
    }
  });

  r.patch("/sessions/:id/candidates", validateBody(BODIES.folders["PATCH /sessions/:id/candidates"]), (req, res) => {
    const session = store.getScanSession(req.params.id);
    if (!session) return res.status(404).json({ error: "Session not found" });
    if (session.status !== "review") {
      return res.status(400).json({ error: "Session is no longer in review" });
    }

    type CandPatch = Partial<AnalyzeCandidate> & { temp_id: string };
    const updates: CandPatch[] = Array.isArray(req.body?.candidates)
      ? req.body.candidates
      : [req.body];
    const byId = new Map<string, CandPatch>(updates.map((u) => [u.temp_id, u]));

    const candidates = session.candidates.map((c) => {
      const u = byId.get(c.temp_id);
      if (!u) return c;
      const next: AnalyzeCandidate = {
        ...c,
        type: u.type !== undefined ? String(u.type) : c.type,
        name: u.name !== undefined ? String(u.name) : c.name,
        family: u.family !== undefined ? u.family : c.family,
        decision: u.decision !== undefined ? u.decision : c.decision,
        labels: u.labels !== undefined ? u.labels : c.labels,
      };
      const secretLike = next.family === "secret" || next.family === "unknown";
      next.needs_type = secretLike && !String(next.type || "").trim();
      next.needs_name = secretLike && !String(next.name || "").trim();
      next.ready = !next.needs_type && !next.needs_name;
      return next;
    });

    const ready = candidates.filter((c) => c.ready && c.decision !== "discard").length;
    const needs = candidates.filter((c) => !c.ready && c.decision !== "discard").length;
    const discarded = candidates.filter((c) => c.decision === "discard").length;

    const updated = store.updateScanSession(req.params.id, {
      candidates,
      summary: {
        ...session.summary,
        candidates_ready: ready,
        candidates_needs_review: needs,
        candidates_discarded: discarded,
        candidates_total: candidates.length,
      },
    });
    res.json(updated);
  });

  // NOTE: the old near-duplicate `/sessions/:id/commit` endpoint was removed
  // (audit AUD-022) — the frontend only calls `/apply`, and the two copies
  // had silently diverged (different pending-candidate handling).
  r.post("/sessions/:id/apply", validateBody(BODIES.folders["POST /sessions/:id/apply"]), wrapAsync(async (req, res) => {
    // Atomic claim (AUD-009): flip review→committing BEFORE the long awaited
    // save loop, so a double-click / concurrent SSE-triggered retry cannot
    // re-enter and commit the candidate set twice.
    const session = store.claimScanSession(req.params.id, "review", "committing");
    if (!session) {
      return res.status(400).json({ error: "Session not found or already closed" });
    }

    const settings = store.getSettings();
    const saved = [];
    const parked = [];
    let discarded = 0;

    // Audit 8.5: idempotent apply. temp_ids saved by an earlier (possibly
    // failed) attempt are persisted on the session after EACH save, so a
    // retry after a mid-loop failure never duplicates entries.
    const applied = new Set<string>(session.applied_temp_ids || []);
    const persistApplied = () =>
      store.updateScanSession(req.params.id, { applied_temp_ids: [...applied] });

    try {
      for (const c of session.candidates) {
        if (store.isLocked()) throw new Error("Vault locked during apply");
        if (c.temp_id && applied.has(c.temp_id)) continue;
        const decision = c.decision || "pending";
        if (decision === "discard") {
          discarded++;
          continue;
        }

        let park = false;
        if (decision === "park") park = true;
        else if (decision === "save") park = false;
        else {
          park = !c.ready;
        }

        const entry = await saveCandidate(store, settings, {
          value: c.value,
          type: park && !c.type ? "" : c.type,
          name: park && !c.name ? "" : c.name,
          raw_fragment: c.raw_fragment,
          labels: c.labels,
          type_aliases: c.type_aliases,
          family: c.family,
          paste_id: session.id,
          source_file: c.source_file,
          allow_incomplete: true,
        });
        if (entry.status === "saved") saved.push(entry);
        else parked.push(entry);
        if (c.temp_id) {
          applied.add(c.temp_id);
          persistApplied();
        }
      }
    } catch (e: any) {
      // Roll the claim back so the user can retry instead of a session
      // stranded in "committing" forever.
      store.updateScanSession(req.params.id, { status: "review" });
      addLog("FOLDER", `Apply failed mid-way for session ${req.params.id.slice(0, 8)} (rolled back to review): ${e?.message || e}`);
      return res.status(500).json({ error: "Internal server error" });
    }

    store.updateScanSession(req.params.id, {
      status: "committed",
      summary: {
        ...session.summary,
        candidates_discarded: discarded,
      },
    });

    addLog(
      "FOLDER",
      `Applied session: ${saved.length} saved, ${parked.length} unidentified, ${discarded} discarded`
    );
    sendSSE("folders-changed", { action: "apply", saved: saved.length, parked: parked.length });
    res.json({
      saved_count: saved.length,
      parked_count: parked.length,
      discarded_count: discarded,
      saved,
      parked,
    });
  }));

  r.post("/sessions/:id/discard", validateBody(BODIES.folders["POST /sessions/:id/discard"]), (req, res) => {
    // Same atomic claim — discard while an apply is mid-flight is refused.
    const claimed = store.claimScanSession(req.params.id, "review", "discarded");
    if (!claimed) return res.status(400).json({ error: "Session not found or already closed" });
    addLog("FOLDER", `Discarded scan session ${req.params.id.slice(0, 8)}`);
    res.json({ success: true });
  });

  // NOTE: the old `/:id/unwatch` pause-watching endpoint was removed (audit
  // AUD-022) — no UI caller existed; DELETE /:id fully removes the folder.

  r.delete("/:id", (req, res) => {
    watchers.stop(req.params.id);
    const ok = store.removeWatchedFolder(req.params.id);
    if (!ok) return res.status(404).json({ error: "Not found" });
    res.json({ success: true });
  });

  return r;
}

export function fsRoutes(_ctx: RouteContext) {
  const r = Router();

  // NOTE: the old `GET /roots` duplicate was removed (audit AUD-022) — the
  // frontend opens the picker via /list with an empty path, which already
  // returns the root listing.
  r.get("/list", async (req, res) => {
    if (isHosted()) return res.status(404).json({ error: "Not available in hosted mode" });
    try {
      const dirPath = String(req.query.path || "").trim();
      if (!dirPath) {
        return res.json({
          path: "",
          parent: null,
          entries: listFsRoots().map((r) => ({
            name: r.label,
            path: r.path,
            isDirectory: true,
          })),
        });
      }
      res.json(await listDirectory(dirPath));
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  return r;
}
