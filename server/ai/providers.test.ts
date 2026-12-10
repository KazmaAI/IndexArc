import { describe, it, expect, afterEach } from "vitest";
import { resolveVerbatimValue, analyzePaste, autoComplete, embedText } from "./providers.js";
import { DEFAULT_SETTINGS } from "../types.js";

describe("resolveVerbatimValue — verbatim paste preservation", () => {
  it("recovers leading underscore stripped by LLM", () => {
    expect(resolveVerbatimValue("mysecret_123", "_mysecret_123")).toBe("_mysecret_123");
  });
  it("recovers double leading underscore", () => {
    expect(resolveVerbatimValue("leading_secret", "__leading_secret")).toBe("__leading_secret");
  });
  it("recovers underscore normalized to space", () => {
    expect(resolveVerbatimValue("my secret middle", "my_secret_middle")).toBe("my_secret_middle");
  });
  it("recovers http prefix stripped", () => {
    expect(resolveVerbatimValue("example.com/_path_with_underscore", "https://example.com/_path_with_underscore")).toBe("https://example.com/_path_with_underscore");
    expect(resolveVerbatimValue("test.com/api_key_123", "http://test.com/api_key_123")).toBe("http://test.com/api_key_123");
  });
  it("preserves already verbatim", () => {
    expect(resolveVerbatimValue("_secret", "_secret")).toBe("_secret");
    expect(resolveVerbatimValue("https://example.com/path", "https://example.com/path")).toBe("https://example.com/path");
  });
  it("handles env value with underscore", () => {
    expect(resolveVerbatimValue("_secret_value", "TOKEN=_secret_value")).toBe("_secret_value");
  });
});

// ── Cloud egress consent gates (regression: analyzePaste/autoComplete were
// ungated — raw pasted secrets left the machine with consent OFF) ──────────
const LOOPBACK_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/;

describe("cloudEgressAllowed gates", () => {
  const realFetch = globalThis.fetch;
  let fetchedUrls: string[] = [];

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const stubFetch = () => {
    fetchedUrls = [];
    (globalThis as any).fetch = async (input: any) => {
      const url = typeof input === "string" ? input : String(input?.url ?? "");
      fetchedUrls.push(url);
      throw new Error(`network blocked by test: ${url}`);
    };
  };
  const cloudCalls = () => fetchedUrls.filter((u) => !LOOPBACK_RE.test(u));

  it("analyzePaste: consent OFF + Gemini key → heuristics only, zero cloud calls", async () => {
    stubFetch();
    const settings = {
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: false,
    };
    const res = await analyzePaste("GOCSPX-test-secret-value", settings);
    expect(res.provider_used).toBe("heuristic");
    expect(res.candidates.length).toBeGreaterThan(0); // heuristics still extract it
    expect(cloudCalls()).toEqual([]);
  });

  it("analyzePaste: consent ON + ordinary paste → the cloud branch is actually reached", async () => {
    stubFetch();
    const settings = {
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: true,
    };
    await analyzePaste("Please summarize this harmless note", settings);
    expect(fetchedUrls.length).toBeGreaterThan(0);
  });

  it("analyzePaste: consent ON + raw secrets → verbatim local extraction, zero cloud calls", async () => {
    stubFetch();
    const settings = {
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: true,
    };
    const res = await analyzePaste("GOCSPX-test-secret-value", settings);
    expect(res.candidates.some((c) => c.value === "GOCSPX-test-secret-value" && c.family === "secret")).toBe(true);
    expect(fetchedUrls).toEqual([]);
  });

  it("analyzePaste: consent ON + raw .env blob → no cloud, verbatim values, nothing dropped", async () => {
    stubFetch();
    const settings = {
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: true,
    };
    const res = await analyzePaste("OPENAI_API_KEY=sk-test-secret-value\nGREETING=hello", settings);
    expect(res.candidates.some((c) => c.value === "sk-test-secret-value")).toBe(true);
    expect(fetchedUrls).toEqual([]);
  });

  // Audit 7.2: novel-format secrets embedded in prose must also stay local.
  const consentOn = () =>
    ({
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: true,
    }) as typeof DEFAULT_SETTINGS;

  it("analyzePaste: prose password stays local (no cloud call)", async () => {
    stubFetch();
    const res = await analyzePaste("the office wifi password is VioletTiger42! change it on Friday", consentOn());
    expect(res.provider_used).toBe("heuristic");
    expect(fetchedUrls).toEqual([]);
  });

  it("analyzePaste: Arabic prose password stays local", async () => {
    stubFetch();
    await analyzePaste("كلمة المرور هي VioletTiger42 لا تنسَ تغييرها", consentOn());
    expect(fetchedUrls).toEqual([]);
  });

  it("analyzePaste: high-entropy token embedded in prose stays local", async () => {
    stubFetch();
    await analyzePaste("deploy note: the staging key we discussed is X7kP2mQ9wZ8vN4bR6tY3uI1oP — rotate it Friday", consentOn());
    expect(fetchedUrls).toEqual([]);
  });

  it("analyzePaste: base64-like blob stays local", async () => {
    stubFetch();
    await analyzePaste("backup token aGVsbG8gd29ybGQtc3Rha2luZy1rZXktbWF0ZXJpYWwtdmFsdWU", consentOn());
    expect(fetchedUrls).toEqual([]);
  });

  it("analyzePaste: ordinary prose with a URL still reaches the cloud branch", async () => {
    stubFetch();
    await analyzePaste("check https://example.com/some/long/path/segment for the launch checklist", consentOn());
    expect(fetchedUrls.length).toBeGreaterThan(0);
  });

  it("autoComplete: consent OFF + Gemini key → null, zero cloud calls", async () => {
    stubFetch();
    const settings = {
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: false,
    };
    expect(await autoComplete(settings, "deploy the key", 16)).toBeNull();
    expect(cloudCalls()).toEqual([]);
  });

  it("embedText: heuristic override must not fall back to cloud without consent", async () => {
    stubFetch();
    const settings = {
      ...DEFAULT_SETTINGS,
      ai_provider: "api" as const,
      gemini_api_key: "test-key",
      ai_cloud_consent: false,
    };
    expect(await embedText(settings, "name: prod key", "heuristic")).toBeNull();
    expect(cloudCalls()).toEqual([]);
  });
});
