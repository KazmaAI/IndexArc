import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "http";
import { createRequire } from "module";

// Audit 7.5: /api/spellcheck-words must not wait on sequential per-word
// LanguageTool calls (each up to 10s). Bounded concurrency + an overall
// deadline with local-engine fallback; LT responses are byte-capped.
const requireCjs = createRequire(import.meta.url);
const ltMod: any = requireCjs("../shared/languagetool.cjs");
const spellcheck: any = requireCjs("../shared/spellcheck.cjs");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("LanguageTool deadline + bounded concurrency", () => {
  let lt: any;
  let origCheck: any;
  let origEnsure: any;
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    lt = ltMod.getLanguageTool();
    await spellcheck.initLanguageTool().catch(() => {});
    origCheck = lt.check;
    origEnsure = lt._ensureAvailable;
    lt._ensureAvailable = async () => true;
    lt.mode = "local";
    // Warm the local engines: first-use trie init costs seconds under
    // parallel load and is unrelated to the LT deadline being measured.
    await spellcheck.findMisspelled(["hello", "world"], null, null, { deadlineMs: 50 }).catch(() => {});

    server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ blob: "x".repeat(3_000_000) }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
    // Explicit: LT init + engine warm-up can exceed the 10s hook default
    // under coverage instrumentation + parallel load.
  }, 60_000);

  afterAll(async () => {
    lt.check = origCheck;
    lt._ensureAvailable = origEnsure;
    lt.mode = "auto";
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("a slow LT cannot hold spellcheck-words past the deadline", async () => {
    lt.check = async () => {
      await sleep(1200);
      return [{ message: "bad" }];
    };
    const words = Array.from({ length: 10 }, (_, i) => `zqxwkj${"abcdefghij"[i]}plugh`);
    const t0 = Date.now();
    const bad = await spellcheck.findMisspelled(words, null, null, { deadlineMs: 250 });
    const elapsed = Date.now() - t0;
    expect(Array.isArray(bad)).toBe(true);
    // Sequential LT would take 10 × 1200ms = 12s; deadline race + local
    // fallback must land far below that.
    expect(elapsed, `took ${elapsed}ms`).toBeLessThan(6000);
  }, 30_000);

  it("LT checks run with bounded concurrency", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    lt.check = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(30);
      inFlight--;
      return [];
    };
    const words = Array.from({ length: 40 }, (_, i) => `wordzz${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcdefghijklmnopqrstuvwxyz"[Math.floor(i / 26)]}qq`);
    const t0 = Date.now();
    await spellcheck.findMisspelled(words, null, null, { deadlineMs: 5000 });
    const elapsed = Date.now() - t0;
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(8);
    expect(elapsed).toBeLessThan(1500); // sequential would be ~1200ms+overhead per 40×30ms... bounded is faster
  }, 30_000);

  it("_httpRequest rejects oversized LT responses", async () => {
    await expect(
      lt._httpRequest({ protocol: "http:", hostname: "127.0.0.1", port, path: "/", method: "GET", headers: {} }, null)
    ).rejects.toThrow(/exceed|too large/i);
  }, 30_000);
});
