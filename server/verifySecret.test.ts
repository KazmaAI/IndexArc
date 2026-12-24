import { afterEach, describe, expect, it, vi } from "vitest";
import { verifierKindForSecret } from "../shared/secretVerify.js";
import { verifySecret } from "./verifySecret.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

describe("verifier prefix ordering", () => {
  it("checks specific provider prefixes before generic OpenAI sk-", () => {
    expect(verifierKindForSecret("sk-ant-api03-test")).toBe("anthropic");
    expect(verifierKindForSecret("sk-or-v1-test")).toBe("openrouter");
    expect(verifierKindForSecret("sk-proj-test")).toBe("openai");
    expect(verifierKindForSecret("sk-test")).toBe("openai");
    expect(verifierKindForSecret("sk-or-test")).toBe("openrouter");
    expect(verifierKindForSecret("sk-ant-test")).toBe("anthropic");
    expect(verifierKindForSecret("sk_live_test")).toBe("stripe");
    expect(verifierKindForSecret("sk_test_test")).toBe("stripe");
  });

  it("recognizes all supported providers + rejects unknown", () => {
    expect(verifierKindForSecret("AIza-test")).toBe("gemini");
    expect(verifierKindForSecret("gsk_test")).toBe("groq");
    expect(verifierKindForSecret("ghp_test")).toBe("github");
    expect(verifierKindForSecret("gho_test")).toBe("github");
    expect(verifierKindForSecret("ghu_test")).toBe("github");
    expect(verifierKindForSecret("ghs_test")).toBe("github");
    expect(verifierKindForSecret("ghr_test")).toBe("github");
    expect(verifierKindForSecret("github_pat_test")).toBe("github");
    expect(verifierKindForSecret("GOCSPX-test")).toBeNull();
  });
});

describe("verifySecret", () => {
  it("uses hardcoded read-only provider endpoints + safe identity only", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = (async (url: any, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ login: "owner", raw: "must-not-return", result: { username: "owner" } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    const output = await verifySecret("ghp_test-secret");
    expect(calls[0].url).toBe("https://api.github.com/user");
    expect(calls[0].init?.method).toBe("GET");
    expect(calls[0].init?.headers).toEqual({ Authorization: "Bearer ghp_test-secret", "User-Agent": "KazVault" });
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect(output).toMatchObject({ testable: true, valid: true, status: 200, identity: "owner" });
    expect(JSON.stringify(output)).not.toContain("must-not-return");
    expect(JSON.stringify(output)).not.toContain("ghp_test-secret");
    expect(Object.keys(output).sort()).toEqual(["checked_at", "identity", "status", "testable", "valid"]);
  });

  it("checks Anthropic + OpenRouter + OpenAI + Gemini + Groq + Telegram + Stripe exact requests", async () => {
    const cases = [
      ["sk-ant-key", "https://api.anthropic.com/v1/models", "x-api-key"],
      ["sk-or-key", "https://openrouter.ai/api/v1/auth/key", "Authorization"],
      ["sk-proj-key", "https://api.openai.com/v1/models", "Authorization"],
      ["AIza-key", "https://generativelanguage.googleapis.com/v1beta/models", "x-goog-api-key"],
      ["gsk_key", "https://api.groq.com/openai/v1/models", "Authorization"],
      ["12345678:abcdefghijklmnopqrstuvwxyzABCDEFGH", "https://api.telegram.org/bot12345678:abcdefghijklmnopqrstuvwxyzABCDEFGH/getMe", null],
      ["sk_live_key", "https://api.stripe.com/v1/balance", "Authorization"],
    ] as const;
    for (const [secret, url] of cases) {
      const calls: { url: string; init?: RequestInit }[] = [];
      globalThis.fetch = (async (input: any, init?: RequestInit) => { calls.push({ url: String(input), init }); return new Response("{}", { status: 401 }); }) as typeof fetch;
      const output = await verifySecret(secret);
      expect(calls[0].url).toBe(url);
      expect(output).toMatchObject({ testable: true, valid: false, status: 401 });
      expect(JSON.stringify(output)).not.toContain(secret);
      expect(calls[0].url.startsWith("https://")).toBe(true);
    }
  });

  it("returns only Telegram result.username as safe @identity", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, result: { username: "mybot", token: "secret" } }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
    const output = await verifySecret("12345678:abcdefghijklmnopqrstuvwxyzABCDEFGH");
    expect(output.identity).toBe("@mybot");
    expect(JSON.stringify(output)).not.toContain("secret");
  });

  it("returns scrubbed invalid + network_error results without raw provider errors", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "raw secret body" }), { status: 401 })) as typeof fetch;
    let output = await verifySecret("sk-test");
    expect(output).toMatchObject({ testable: true, valid: false, status: 401 });
    expect(JSON.stringify(output)).not.toContain("raw secret body");
    const secret = "12345678:abcdefghijklmnopqrstuvwxyzABCDEFGH";
    globalThis.fetch = (async () => { throw new Error(`network failed for https://api.telegram.org/bot${secret}/getMe`); }) as typeof fetch;
    output = await verifySecret(secret);
    expect(output).toMatchObject({ testable: true, valid: false, status: 0, network_error: true });
    expect(JSON.stringify(output)).not.toContain(secret);
    expect(JSON.stringify(output)).not.toContain("api.telegram.org");
  });

  it("does not call network for unsupported entries", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await verifySecret("ordinary note")).toMatchObject({ testable: false, valid: false, status: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
