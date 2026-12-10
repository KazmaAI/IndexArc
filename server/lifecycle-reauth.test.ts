import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import { ensurePortableLayout, type PortablePaths } from "./paths.js";
import { VaultStore } from "./store.js";
import { AuditLog } from "./audit.js";
import { FolderWatcherManager } from "./services/folderWatcher.js";
import { createApp } from "./app.js";

// Audit Phase 6.2/6.3: emergency restore and recovery-key removal are
// destructive lifecycle actions — an unlocked token alone must not suffice.
const PASSWORD = "correct horse battery staple";

describe("lifecycle re-authentication", () => {
  let tmpDir: string;
  let paths: PortablePaths;
  let store: VaultStore;
  let watchers: FolderWatcherManager;
  let server: http.Server;
  let port = 0;
  const prevEmergency = process.env.INDEXARC_EMERGENCY_DIR;
  const prevHosted = process.env.HOSTED;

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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-lifecycle-"));
    process.env.INDEXARC_EMERGENCY_DIR = path.join(tmpDir, "emergency-shared");
    paths = ensurePortableLayout(tmpDir);
    store = new VaultStore(paths);
    watchers = new FolderWatcherManager(store, () => store.getSettings());
    const { app } = createApp({ paths, store, audit: new AuditLog(paths), watchers });
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
    await store.setupPassword(PASSWORD);
    store.createEntry({
      value: "sk-lifecycle",
      type: "api key",
      name: "L",
      raw_fragment: "",
      labels: [],
      type_aliases: [],
      status: "saved",
      family: "secret",
    } as any);
  }, 120_000);

  afterAll(async () => {
    watchers?.stopAll();
    await new Promise<void>((r) => server.close(() => r()));
    if (prevEmergency === undefined) delete process.env.INDEXARC_EMERGENCY_DIR;
    else process.env.INDEXARC_EMERGENCY_DIR = prevEmergency;
    if (prevHosted === undefined) delete process.env.HOSTED;
    else process.env.HOSTED = prevHosted;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("emergency restore without the master password is refused; with it, allowed", async () => {
    const name = store.createEmergencySnapshot();
    expect(name).toBeTruthy();

    const noPw = await call("POST", "/api/emergency/restore", { name });
    expect(noPw.status).toBe(401);

    const wrongPw = await call("POST", "/api/emergency/restore", { name, password: "wrong-password-here" });
    expect(wrongPw.status).toBe(401);

    const ok = await call("POST", "/api/emergency/restore", { name, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
  });

  it("recovery-key removal without the master password is refused; with it, allowed", async () => {
    // Restore above leaves the vault locked; unlock first.
    if (store.isLocked()) expect(await store.unlock(PASSWORD)).toBe(true);
    store.createRecoveryKey();
    expect(store.recoveryStatus().enabled).toBe(true);

    const noPw = await call("POST", "/api/vault/recovery/remove", {});
    expect(noPw.status).toBe(400);
    expect(store.recoveryStatus().enabled).toBe(true);

    const ok = await call("POST", "/api/vault/recovery/remove", { password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(store.recoveryStatus().enabled).toBe(false);
  });
});
