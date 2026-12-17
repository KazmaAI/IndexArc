import { addLog } from "../../logs.js";
import { redactText } from "../../diagnostics.js";
import { endpointLoopbackOrConfigured, isHosted } from "../../hosted.js";

export const OLLAMA_DEFAULT_BASE = "http://127.0.0.1:11434";

export type ProviderBaseKind = "ollama" | "local_openai";

function loopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

/** Link-local (169.254.0.0/16, fe80::/10) and cloud-metadata destinations. */
function linkLocalOrMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "metadata.google.internal" || h === "metadata" || h === "instance-data") return true;
  if (/^169\.254\./.test(h) || h.includes(":169.254.")) return true;
  const firstHextet = Number.parseInt(h.split(":")[0] || "", 16);
  if (Number.isFinite(firstHextet) && firstHextet >= 0xfe80 && firstHextet <= 0xfebf) return true;
  return false;
}

/**
 * Audit 7.3: why a configured provider base URL must not be used, or null
 * when it may be. Base URLs carry vault content, so off-loopback requires
 * HTTPS (except an explicitly env-configured internal endpoint in HOSTED
 * mode), embedded credentials are refused, and link-local/metadata targets
 * are refused everywhere.
 */
export function providerBaseProblem(rawInput: string, kind?: ProviderBaseKind): string | null {
  const raw = String(rawInput || "").trim();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "not a valid URL";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "must be http/https";
  if (!u.hostname) return "must include a hostname";
  if (u.username || u.password) return "must not contain credentials";
  if (linkLocalOrMetadataHost(u.hostname)) return "link-local/metadata destinations are not allowed";
  if (u.protocol === "http:" && !loopbackHostname(u.hostname)) {
    if (kind && isHosted() && endpointLoopbackOrConfigured(raw, kind)) return null;
    return "non-loopback provider URLs must use https";
  }
  return null;
}

/** Byte-capped response body read — a hostile/buggy endpoint cannot OOM us. */
export async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Error(`response body exceeds ${maxBytes} bytes`);
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`response body exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readJsonCapped<T = any>(res: Response, maxBytes = 1_000_000): Promise<T> {
  return JSON.parse(await readBodyCapped(res, maxBytes)) as T;
}

// Base URLs come from settings and end up in fetch targets that carry vault
// content. Anything providerBaseProblem rejects falls through to the next
// provider instead of erroring the request path.
export function safeBaseUrl(url: string | undefined, label: string): string | null {
  const raw = String(url || "").trim();
  const problem = providerBaseProblem(raw, "local_openai");
  if (problem) {
    addLog("AI", `${label}: invalid base URL (${problem}) — skipping provider`);
    return null;
  }
  return raw.replace(/\/$/, "");
}

/**
 * Validated Ollama base URL. Falls back to the loopback default when unset
 * or malformed — every ollama_base_url use must go through this (a raw
 * string used to produce confusing fetch errors, and an attacker-edited
 * non-loopback URL silently became an egress endpoint).
 * Note: consent for a non-loopback URL is still governed by isLocal +
 * cloudEgressAllowed before any adapter call.
 */
export function ollamaBase(settings: { ollama_base_url?: string }, label: string): string {
  const raw = String(settings.ollama_base_url || "").trim();
  if (!raw) return OLLAMA_DEFAULT_BASE;
  const problem = providerBaseProblem(raw, "ollama");
  if (problem) {
    addLog("AI", `${label}: invalid ollama_base_url (${problem}) — using loopback default`);
    return OLLAMA_DEFAULT_BASE;
  }
  return raw.replace(/\/$/, "");
}

export function isLoopback(url: string | undefined): boolean {
  try {
    const u = new URL(String(url || ""));
    return u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1";
  } catch {
    return false;
  }
}

/** POST to an OpenAI-compatible /chat/completions endpoint. */
export async function fetchOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  prompt: string,
  system: string,
  extraHeaders: Record<string, string> = {},
  useJsonFormat = true
): Promise<string | null> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...extraHeaders,
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const body = {
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      temperature: 0.1,
      ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
    };

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });

    if (!res.ok) {
      const errText = await readBodyCapped(res, 64_000).catch(() => "");
      addLog("AI_COMPATIBLE", `HTTP ${res.status}: ${redactText(errText).slice(0, 200)}`);
      return null;
    }

    const data = await readJsonCapped<{
      choices?: { message?: { content?: string } }[];
      error?: any;
    }>(res);

    if (data.error) {
      addLog("AI_COMPATIBLE", `API Error: ${redactText(JSON.stringify(data.error)).slice(0, 200)}`);
      return null;
    }

    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch (e: any) {
    addLog("AI_COMPATIBLE", `Fetch failed: ${e.message}`);
    return null;
  }
}

/** POST to an OpenAI-compatible /embeddings endpoint. */
export async function fetchOpenAiEmbeddings(
  url: string,
  apiKey: string,
  model: string,
  text: string
): Promise<number[] | null> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        input: text.slice(0, 8000),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) return null;
    const data = await readJsonCapped<{ data?: { embedding: number[] }[] }>(res);
    return data.data?.[0]?.embedding || null;
  } catch (e: any) {
    addLog("AI_EMBED", `OpenAI compatible embed failed: ${e.message}`);
    return null;
  }
}
