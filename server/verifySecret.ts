import { verifierKindForSecret, type VerifierKind } from "../shared/secretVerify.js";

export interface SecretVerificationResult {
  testable: boolean;
  valid: boolean;
  status: number;
  network_error?: boolean;
  identity?: string;
  checked_at: string;
}

function result(testable: boolean, valid: boolean, status: number, extra: { network_error?: boolean; identity?: string } = {}): SecretVerificationResult {
  return { testable, valid, status, checked_at: new Date().toISOString(), ...extra };
}

function requestFor(kind: VerifierKind, secret: string): { url: string; headers: Record<string, string> } {
  switch (kind) {
    case "anthropic":
      return { url: "https://api.anthropic.com/v1/models", headers: { "x-api-key": secret, "anthropic-version": "2023-06-01" } };
    case "openrouter":
      return { url: "https://openrouter.ai/api/v1/auth/key", headers: { Authorization: `Bearer ${secret}` } };
    case "openai":
      return { url: "https://api.openai.com/v1/models", headers: { Authorization: `Bearer ${secret}` } };
    case "gemini":
      return { url: "https://generativelanguage.googleapis.com/v1beta/models", headers: { "x-goog-api-key": secret } };
    case "groq":
      return { url: "https://api.groq.com/openai/v1/models", headers: { Authorization: `Bearer ${secret}` } };
    case "github":
      return { url: "https://api.github.com/user", headers: { Authorization: `Bearer ${secret}`, "User-Agent": "KazVault" } };
    case "telegram":
      return { url: `https://api.telegram.org/bot${secret}/getMe`, headers: {} };
    case "stripe":
      return { url: "https://api.stripe.com/v1/balance", headers: { Authorization: `Bearer ${secret}` } };
  }
}

async function safeIdentity(kind: VerifierKind, response: Response): Promise<string | undefined> {
  if (!response.ok) return undefined;
  try {
    const data = await response.json() as any;
    if (kind === "github" && typeof data?.login === "string") return data.login;
    if (kind === "telegram" && typeof data?.result?.username === "string") return `@${data.result.username}`;
  } catch { /* identity is optional */ }
  return undefined;
}

/** Explicit, user-triggered read-only verification against hardcoded provider origins. */
export async function verifySecret(rawSecret: string): Promise<SecretVerificationResult> {
  const kind = verifierKindForSecret(rawSecret);
  if (!kind) return result(false, false, 0);
  const secret = rawSecret.trim();
  const request = requestFor(kind, secret);
  try {
    const response = await fetch(request.url, {
      method: "GET",
      headers: request.headers,
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    const identity = await safeIdentity(kind, response.clone());
    return result(true, response.ok, response.status, identity ? { identity } : {});
  } catch {
    // Provider/network errors are deliberately scrubbed; fetch errors can contain URLs.
    return result(true, false, 0, { network_error: true });
  }
}
