import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { createApp } from "./app.js";
import { AuditLog } from "./audit.js";
import { ensurePortableLayout, type PortablePaths } from "./paths.js";
import { FolderWatcherManager } from "./services/folderWatcher.js";
import { VaultStore } from "./store.js";
import { protectedAiGuard } from "./routes/ai.js";

const protectedContent = "alpha bravo charlie protected";
const scratchpadContent = "<p>alpha <strong>bravo</strong> charlie</p>";

describe("protectedAiGuard", () => {
  const store = {
    isLocked: () => false,
    peekScratchpadTabs: () => [
      { id: "protected", protected: true, content: `<p>${protectedContent}</p>` },
      { id: "plain", protected: false, content: protectedContent },
    ],
  } as any;

  it("rejects a protected tab id", () => {
    expect(protectedAiGuard(store, "protected", "anything")).toBe(true);
  });

  it("rejects protected content contained in a request", () => {
    expect(protectedAiGuard(store, "plain", `prefix ${protectedContent} suffix`)).toBe(true);
  });

  it("rejects a request contained in protected content", () => {
    expect(protectedAiGuard(store, "plain", "alpha bravo")).toBe(false); // too short
    expect(protectedAiGuard(store, "plain", "alpha bravo charlie")).toBe(true);
  });

  it("ignores HTML markup and case when checking containment", () => {
    expect(protectedAiGuard(store, "plain", "ALPHA BRAVO CHARLIE PROTECTED")).toBe(true);
  });

  it("allows unprotected content", () => {
    expect(protectedAiGuard(store, "plain", "completely different content")).toBe(false);
  });

  // Audit 7.4: exact-substring checks are bypassed by mutating or reordering
  // a protected excerpt. Token-overlap must catch both.
  it("rejects a mutated protected excerpt (one word swapped)", () => {
    expect(protectedAiGuard(store, "plain", "alpha bravo delta protected")).toBe(true);
  });

  it("rejects a reordered protected excerpt", () => {
    expect(protectedAiGuard(store, "plain", "protected charlie bravo alpha")).toBe(true);
  });

  it("rejects a diluted mutated excerpt (protected-side overlap)", () => {
    const filler = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod";
    expect(protectedAiGuard(store, "plain", `alpha bravo delta protected ${filler}`)).toBe(true);
  });

  it("allows text sharing only common short words with a protected note", () => {
    expect(protectedAiGuard(store, "plain", "the alpha and bravo report is ready")).toBe(false);
  });

  it("fails closed when locked", () => {
    expect(protectedAiGuard({ ...store, isLocked: () => true }, undefined, undefined)).toBe(true);
  });
});

describe("protected scratchpad AI routes and retrieval", () => {
  let tmpDir: string;
  let paths: PortablePaths;
  let store: VaultStore;
  let watchers: FolderWatcherManager;
  let server: http.Server;
  let port = 0;

  async function call(method: string, route: string, body?: unknown) {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: { "x-indexarc-token": String(process.env.INDEXARC_API_TOKEN || ""), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-protected-ai-"));
    paths = ensurePortableLayout(tmpDir);
    store = new VaultStore(paths);
    store.saveSettings({ llm_provider_override: "heuristic", auto_lock_minutes: 0 });
    store.saveScratchpad([
      { id: "protected", title: "Protected", content: `<p>${protectedContent}</p>` },
      { id: "plain", title: "Plain", content: scratchpadContent },
    ]);
    store.setScratchpadTabProtected("protected", true);
    watchers = new FolderWatcherManager(store, () => store.getSettings());
    const { app } = createApp({ paths, store, audit: new AuditLog(paths), watchers });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    watchers.stopAll();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it("POST /api/analyze rejects a protected tab id", async () => {
    const result = await call("POST", "/api/analyze", { content: "harmless request", tab_id: "protected" });
    expect(result.status).toBe(423);
  });

  it("POST /api/analyze rejects protected containment", async () => {
    const result = await call("POST", "/api/analyze", { content: `copy ${protectedContent}`, tab_id: "plain" });
    expect(result.status).toBe(423);
  });

  it("POST /api/analyze accepts unrelated content", async () => {
    const result = await call("POST", "/api/analyze", { content: "ordinary note with no secrets", tab_id: "plain" });
    expect(result.status).toBe(200);
  });

  it("POST /api/autocomplete returns done + empty output instead of echoing prefix", async () => {
    const result = await call("POST", "/api/autocomplete", { prefix: "harmless prefix", maxTokens: 16, tab_id: "plain" });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ completion: "", done: true });
  });

  it("POST /api/ask rejects a query containing protected content", async () => {
    const result = await call("POST", "/api/ask", { query: protectedContent, tab_id: "plain" });
    expect(result.status).toBe(423);
  });

  it("POST /api/ask filters protected scratchpad before retrieval and strips HTML", async () => {
    const result = await call("POST", "/api/ask", { query: "alpha bravo", limit: 20 });
    expect(result.status).toBe(200);
    const scratchpad = (result.body.results ?? []).filter((r: any) => r.entry.id.startsWith("scratchpad:"));
    expect(scratchpad.map((r: any) => r.entry.id)).toEqual(["scratchpad:plain"]);
    expect(scratchpad[0].entry.value).toBe("alpha bravo charlie");
    expect(scratchpad[0].entry.value).not.toContain("<strong>");
    expect(scratchpad[0].entry.value).not.toContain(protectedContent);
  });
});
