import { afterEach, describe, expect, it } from "vitest";
import { analyzePaste, autoComplete } from "./ai/providers.js";
import { askVault } from "./services/ask.js";
import { DEFAULT_SETTINGS } from "./types.js";

const PLACEHOLDER = "{{vault:OPENAI_KEY}}";
const ACTUAL_SECRET = "actual-secret-value-12345";
const realFetch = globalThis.fetch;
let outboundBodies: string[] = [];

const cloudSettings = {
  ...DEFAULT_SETTINGS,
  ai_provider: "api" as const,
  llm_provider_override: "api" as const,
  gemini_api_key: "test-key",
  ai_cloud_consent: true,
};

function stubCloudFetch() {
  outboundBodies = [];
  globalThis.fetch = (async (_input: any, init?: any) => {
    if (init?.body != null) outboundBodies.push(String(init.body));
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }], choices: [{ message: { content: "ok" } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

afterEach(() => { globalThis.fetch = realFetch; });

describe("secret-safe {{vault:KEY_NAME}} runbook references", () => {
  it("never expands placeholders in analyzePaste", async () => {
    stubCloudFetch(); await analyzePaste(PLACEHOLDER, cloudSettings); expect(outboundBodies.join("\n")).toContain(PLACEHOLDER); expect(outboundBodies.join("\n")).not.toContain(ACTUAL_SECRET);
  });

  it("never expands placeholders in autocomplete", async () => { stubCloudFetch(); await autoComplete(cloudSettings, PLACEHOLDER, 16); expect(outboundBodies.join("\n")).toContain(PLACEHOLDER); expect(outboundBodies.join("\n")).not.toContain(ACTUAL_SECRET); });

  it("never expands placeholders in askVault prompts", async () => {
    stubCloudFetch();
    const store = {
      listEntries: () => [{ id: "secret", name: "OPENAI_KEY", value: ACTUAL_SECRET, type: "openai api key", raw_fragment: ACTUAL_SECRET, labels: [], type_aliases: [], status: "saved", family: "secret", created_at: "", updated_at: "" }],
      peekScratchpadTabs: () => [{ id: "runbook", title: "Runbook", content: `<p>${PLACEHOLDER}</p>`, protected: false }],
      getScratchpad: () => [],
      allVectors: () => [],
      isLocked: () => false,
    } as any;
    await askVault(store, cloudSettings, PLACEHOLDER, 12); expect(outboundBodies.join("\n")).not.toContain(ACTUAL_SECRET); if (outboundBodies.some((body) => body.includes("User Query"))) expect(outboundBodies.join("\n")).toContain(PLACEHOLDER);
  });
});
