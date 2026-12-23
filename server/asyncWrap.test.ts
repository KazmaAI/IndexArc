import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { guardAsyncHandlers, unguardedAsyncHandlers } from "./asyncWrap.js";
import { createApp } from "./app.js";
import { VaultStore } from "./store.js";
import { AuditLog } from "./audit.js";
import { ensurePortableLayout } from "./paths.js";
import { FolderWatcherManager } from "./services/folderWatcher.js";

describe("async route guard", () => {
  let server: http.Server | null = null;
  afterEach(async () => {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    server = null;
  });

  it("turns a throw in an unwrapped async handler into a 500 instead of a hung request", async () => {
    const app = express();
    const nested = express.Router();
    nested.get("/deep", async () => {
      throw new Error("boom in nested router");
    });
    app.get("/top", async () => {
      await Promise.resolve();
      throw new Error("boom after await");
    });
    app.use("/n", nested);
    expect(unguardedAsyncHandlers(app)).toBe(2);
    expect(guardAsyncHandlers(app)).toBe(2);
    expect(unguardedAsyncHandlers(app)).toBe(0);
    app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: "Internal server error" });
    });
    server = http.createServer(app);
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    for (const p of ["/top", "/n/deep"]) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(3000) });
      expect(res.status, p).toBe(500);
    }
  });

  it("leaves no unguarded async handler in the real app", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-asyncguard-"));
    try {
      const paths = ensurePortableLayout(tmpDir);
      const store = new VaultStore(paths);
      const watchers = new FolderWatcherManager(store, () => store.getSettings());
      const { app } = createApp({ paths, store, audit: new AuditLog(paths), watchers });
      expect(unguardedAsyncHandlers(app)).toBe(0);
      watchers.stopAll();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
