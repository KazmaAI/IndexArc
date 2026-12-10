import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { ensurePortableLayout, type PortablePaths } from "./paths.js";
import { VaultStore } from "./store.js";
import { AuditLog } from "./audit.js";
import { FolderWatcherManager } from "./services/folderWatcher.js";
import { createApp } from "./app.js";
import { scanFolder } from "./services/folderScan.js";
import { askVault } from "./services/ask.js";
import { DEFAULT_SETTINGS } from "./types.js";

// Audit 8.5: long-operation lock/deadline/single-flight guards.
describe("scan single-flight + lock abort", () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-longop-"));
    fs.writeFileSync(path.join(tmpDir, ".env"), "TOKEN=abc123456789\n");
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const fakeStore = (locked: boolean) =>
    ({
      isLocked: () => locked,
      saveScanSession: (s: unknown) => s,
    }) as any;

  it("concurrent scans of the same folder share one session", async () => {
    const store = fakeStore(false);
    const [a, b] = await Promise.all([
      scanFolder(store, DEFAULT_SETTINGS as any, { folderPath: tmpDir }),
      scanFolder(store, DEFAULT_SETTINGS as any, { folderPath: tmpDir }),
    ]);
    expect(a.id).toBe(b.id);
  });

  it("scan aborts when the vault locks", async () => {
    await expect(
      scanFolder(fakeStore(true), DEFAULT_SETTINGS as any, { folderPath: tmpDir })
    ).rejects.toThrow(/Vault locked during scan/);
  });
});

describe("ask limit clamp + folder apply idempotency", () => {
  let tmpDir: string;
  let paths: PortablePaths;
  let store: VaultStore;
  let watchers: FolderWatcherManager;
  let server: http.Server;
  let port = 0;
  const prevEmergency = process.env.INDEXARC_EMERGENCY_DIR;

  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: {
        "x-indexarc-token": String(process.env.INDEXARC_API_TOKEN || ""),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-longop2-"));
    process.env.INDEXARC_EMERGENCY_DIR = path.join(tmpDir, "emergency-shared");
    paths = ensurePortableLayout(tmpDir);
    store = new VaultStore(paths);
    watchers = new FolderWatcherManager(store, () => store.getSettings());
    const { app } = createApp({ paths, store, audit: new AuditLog(paths), watchers });
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
    for (let i = 0; i < 120; i++) {
      store.createEntry({
        value: `sk-token-${i}-abcdefghij`,
        type: "api token",
        name: `token number ${i}`,
        raw_fragment: "",
        labels: [],
        type_aliases: [],
        status: "saved",
        family: "secret",
      } as any);
    }
  }, 120_000);

  afterAll(async () => {
    watchers?.stopAll();
    await new Promise<void>((r) => server.close(() => r()));
    if (prevEmergency === undefined) delete process.env.INDEXARC_EMERGENCY_DIR;
    else process.env.INDEXARC_EMERGENCY_DIR = prevEmergency;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("askVault clamps an oversized limit to 100", async () => {
    // (explicit timeouts: engine init + provider probes can exceed the 5s default under parallel load)
    const settings = { ...DEFAULT_SETTINGS, llm_provider_override: "heuristic" as const, auto_lock_minutes: 0 };
    const r = await askVault(store, settings, "token", 10_000);
    expect(r.results.length).toBeLessThanOrEqual(100);
    expect(r.results.length).toBeGreaterThan(0);
  }, 60_000);

  it("folder apply skips candidates already applied by an earlier attempt", async () => {
    const mk = (temp_id: string, value: string, name: string) => ({
      temp_id,
      value,
      type: "api token",
      name,
      raw_fragment: "",
      labels: [],
      type_aliases: [],
      family: "secret" as const,
      ready: true,
      needs_type: false,
      needs_name: false,
      confidence: 1,
      source_file: "",
      source_name: "",
      decision: "save" as const,
    });
    // Simulate an earlier partial apply: t1 already saved + recorded.
    store.createEntry({
      value: "sk-first-value-111",
      type: "api token",
      name: "first",
      raw_fragment: "",
      labels: [],
      type_aliases: [],
      status: "saved",
      family: "secret",
    } as any);
    store.saveScanSession({
      id: "sess-longop-1",
      folder_path: tmpDir,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      status: "review",
      watching: false,
      summary: {
        folder_path: tmpDir,
        files_found: 1,
        files_processed: 1,
        files_skipped: 0,
        candidates_total: 2,
        candidates_ready: 2,
        candidates_needs_review: 0,
        candidates_discarded: 0,
        provider_used: "heuristic",
        duration_ms: 1,
      },
      processed_files: [],
      skipped_files: [],
      candidates: [mk("t1", "sk-first-value-111", "first"), mk("t2", "sk-second-value-222", "second")],
      brief: "",
      applied_temp_ids: ["t1"],
    } as any);

    const res = await call("POST", "/api/folders/sessions/sess-longop-1/apply", {});
    expect(res.status).toBe(200);
    const values = store.listEntries().map((e) => e.value);
    expect(values.filter((v) => v === "sk-first-value-111").length).toBe(1);
    expect(values.filter((v) => v === "sk-second-value-222").length).toBe(1);
    const session = store.getScanSession("sess-longop-1");
    expect(session?.applied_temp_ids).toContain("t2");
  }, 60_000);
});
