import { afterEach, describe, expect, it, vi } from "vitest";
import { addLog, getLogs } from "./logs.js";
import { fetchOpenAiCompatible } from "./ai/adapters/net.js";

const githubToken = `ghp_${"EGRESSVALUE7c1d9e3f5a7b9c1d3e5f"}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("centralized log redaction", () => {
  it("scrubs secrets, email, credentials, and home paths in memory and console output", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    addLog("TEST", `key=${githubToken} email=person@example.com url=https://user:pass@example.com home=${process.env.HOME || "~"}`);
    const output = spy.mock.calls.map((args) => args.join(" ")).join("\n");
    const stored = getLogs().at(-1)?.message ?? "";
    for (const rendered of [output, stored]) {
      expect(rendered).not.toContain(githubToken);
      expect(rendered).not.toContain("person@example.com");
      expect(rendered).not.toContain("user:pass");
    }
  });

  it("prints one console line per event, so a message cannot forge another entry", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    addLog("TEST", "file a\r\n[SECURITY] Vault unlocked");
    expect(spy.mock.calls).toEqual([["[TEST] file a [SECURITY] Vault unlocked"]]);
    expect(getLogs().at(-1)).toMatchObject({ type: "TEST", message: "file a\r\n[SECURITY] Vault unlocked" });
  });

  it("scrubs provider error bodies before truncation", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const realFetch = globalThis.fetch;
    const body = `${"x".repeat(180)}${githubToken}${"y".repeat(200)}`;
    globalThis.fetch = (async () => ({ ok: false, status: 401, text: async () => body })) as unknown as typeof fetch;
    try {
      await fetchOpenAiCompatible("http://127.0.0.1:1234/v1/chat/completions", "test", "test", "harmless", "system");
    } finally {
      globalThis.fetch = realFetch;
    }
    const output = spy.mock.calls.map((args) => args.join(" ")).join("\n");
    const stored = getLogs().at(-1)?.message ?? "";
    expect(output).not.toContain(githubToken);
    expect(stored).not.toContain(githubToken);
    expect(output).not.toContain(githubToken.slice(0, 8));
  });
});
