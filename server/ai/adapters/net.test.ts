import { describe, it, expect, vi, afterEach } from "vitest";
import {
  providerBaseProblem,
  safeBaseUrl,
  ollamaBase,
  readJsonCapped,
  fetchOpenAiCompatible,
} from "./net.js";
import { localOpenAiAdapter } from "./openaiCompatible.js";
import { DEFAULT_SETTINGS } from "../../types.js";

// Audit 7.3: provider base URLs carry vault content — https-only off
// loopback, no embedded credentials, no link-local/metadata destinations;
// responses are byte-capped; redirects are never followed.
describe("provider base URL hardening", () => {
  it("rejects plain http to a non-loopback host", () => {
    expect(providerBaseProblem("http://ollama.example.net:11434", "ollama")).toMatch(/https/);
    expect(safeBaseUrl("http://lmstudio.example.net/v1", "local_openai")).toBeNull();
  });

  it("accepts https off-loopback and http on loopback", () => {
    expect(providerBaseProblem("https://ollama.example.net:11434", "ollama")).toBeNull();
    expect(providerBaseProblem("http://127.0.0.1:11434", "ollama")).toBeNull();
    expect(providerBaseProblem("http://localhost:1234/v1", "local_openai")).toBeNull();
    expect(safeBaseUrl("https://lmstudio.example.net/v1", "local_openai")).toBe("https://lmstudio.example.net/v1");
  });

  it("rejects embedded credentials", () => {
    expect(providerBaseProblem("https://user:pass@api.example.net/v1", "local_openai")).toMatch(/credentials/);
    expect(safeBaseUrl("https://user@example.net/v1", "local_openai")).toBeNull();
  });

  it("rejects link-local and cloud-metadata destinations", () => {
    expect(providerBaseProblem("http://169.254.169.254/latest/meta-data", "ollama")).toMatch(/link-local|metadata/);
    expect(providerBaseProblem("https://metadata.google.internal/computeMetadata/v1", "ollama")).toMatch(/link-local|metadata/);
    expect(providerBaseProblem("http://[fe80::1]:11434", "ollama")).toMatch(/link-local|metadata/);
    expect(ollamaBase({ ollama_base_url: "http://169.254.169.254" }, "test")).toBe("http://127.0.0.1:11434");
  });

  it("rejects non-http(s) schemes", () => {
    expect(providerBaseProblem("ftp://127.0.0.1:11434", "ollama")).not.toBeNull();
    expect(providerBaseProblem("not a url", "ollama")).not.toBeNull();
  });
});

describe("capped provider responses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("readJsonCapped parses within-cap bodies and rejects oversized ones", async () => {
    const ok = new Response(JSON.stringify({ hello: "world" }), { headers: { "content-type": "application/json" } });
    await expect(readJsonCapped(ok, 1024)).resolves.toEqual({ hello: "world" });

    const big = new Response(JSON.stringify({ blob: "x".repeat(50_000) }), {
      headers: { "content-type": "application/json" },
    });
    await expect(readJsonCapped(big, 1024)).rejects.toThrow(/exceeds/);
  });

  it("fetchOpenAiCompatible never follows redirects and aborts oversized bodies", async () => {
    let seenInit: any = null;
    vi.stubGlobal(
      "fetch",
      async (_url: any, init: any) => {
        seenInit = init;
        return new Response(JSON.stringify({ blob: "x".repeat(2_000_000) }), {
          headers: { "content-type": "application/json" },
        });
      }
    );
    const out = await fetchOpenAiCompatible("https://api.example.net/v1/chat/completions", "k", "m", "p", "s");
    expect(out).toBeNull();
    expect(seenInit.redirect).toBe("error");
  });
});

describe("localComplete robustness", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const settings = {
    ...DEFAULT_SETTINGS,
    local_openai_base_url: "http://127.0.0.1:1234/v1",
    local_openai_api_key: "test-local-key",
    local_openai_llm_model: "test-model",
  };

  it("a throwing fetch resolves to null instead of rejecting", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(
      localOpenAiAdapter.generate(settings as any, { mode: "complete", prompt: "hi", system: "s" } as any)
    ).resolves.toBeNull();
  });

  it("sends the configured Authorization header like the chat path", async () => {
    let seenInit: any = null;
    vi.stubGlobal(
      "fetch",
      async (_url: any, init: any) => {
        seenInit = init;
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          headers: { "content-type": "application/json" },
        });
      }
    );
    await localOpenAiAdapter.generate(settings as any, { mode: "complete", prompt: "hi", system: "s" } as any);
    expect(seenInit.headers.Authorization).toBe("Bearer test-local-key");
    expect(seenInit.redirect).toBe("error");
  });
});
