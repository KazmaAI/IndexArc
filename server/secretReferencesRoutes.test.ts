import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { AuditLog } from "./audit.js";
import { ensurePortableLayout } from "./paths.js";
import { FolderWatcherManager } from "./services/folderWatcher.js";
import { VaultStore } from "./store.js";

const PLACEHOLDER = "{{vault:OPENAI_KEY}}";
const ACTUAL_SECRET = "actual-secret-value-12345";
let server: http.Server;
let port = 0;
let tmpDir = "";
let store: VaultStore;
let watchers: FolderWatcherManager;
let outboundBodies: string[] = [];
const realFetch = globalThis.fetch;

async function call(route: string, body: unknown) {
  const response = await realFetch(`http://127.0.0.1:${port}${route}`, { method: "POST", headers: { "x-indexarc-token": String(process.env.INDEXARC_API_TOKEN || ""), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return response;
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-secret-refs-"));
  const paths = ensurePortableLayout(tmpDir); store = new VaultStore(paths); watchers = new FolderWatcherManager(store, () => store.getSettings());
  store.saveSettings({ ai_provider: "api", llm_provider_override: "api", gemini_api_key: "test", ai_cloud_consent: true, auto_lock_minutes: 0 });
  store.createEntry({ name: "OPENAI_KEY", value: ACTUAL_SECRET, type: "openai api key", raw_fragment: ACTUAL_SECRET, labels: [], type_aliases: [], status: "saved", family: "secret" });
  const { app } = createApp({ paths, store, audit: new AuditLog(paths), watchers }); server = http.createServer(app); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)); port = (server.address() as any).port;
});

afterAll(async () => { watchers?.stopAll(); await new Promise<void>((resolve) => server?.close(() => resolve())); try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

describe("scratchpad AI routes preserve secret-safe placeholders", () => {
  it("proofread + rewrite + autocomplete + analyze do not expand {{vault:KEY_NAME}}", async () => {
    outboundBodies = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(typeof input === "string" ? input : input?.url ?? input);
      if (url.startsWith(`http://127.0.0.1:${port}`)) return realFetch(input, init); // API call to KazVault itself
      if (init?.body != null) outboundBodies.push(String(init.body));
      return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: PLACEHOLDER }] }, finishReason: "STOP" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    try {
      await call("/api/proofread", { text: PLACEHOLDER }); await call("/api/rewrite", { text: PLACEHOLDER, style: "professional" }); await call("/api/autocomplete", { prefix: PLACEHOLDER, maxTokens: 16 }); await call("/api/analyze", { content: PLACEHOLDER });
    } finally { globalThis.fetch = realFetch; }
    expect(outboundBodies.join("\n")).not.toContain(ACTUAL_SECRET); expect(outboundBodies.join("\n")).toContain(PLACEHOLDER);
  });
});
