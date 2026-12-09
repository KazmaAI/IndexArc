export type VerifierKind =
  | "anthropic"
  | "openrouter"
  | "openai"
  | "gemini"
  | "groq"
  | "github"
  | "telegram"
  | "stripe";

const TELEGRAM_BOT_TOKEN_RE = /^\d{8,12}:[A-Za-z0-9_-]{30,}$/;

/** Specific provider prefixes are checked before generic OpenAI `sk-`. */
export function verifierKindForSecret(rawSecret: string): VerifierKind | null {
  const secret = String(rawSecret ?? "").trim();
  if (!secret) return null;
  if (secret.startsWith("sk-ant-")) return "anthropic";
  if (secret.startsWith("sk-or-")) return "openrouter";
  if (secret.startsWith("sk-proj-") || secret.startsWith("sk-")) return "openai";
  if (secret.startsWith("AIza")) return "gemini";
  if (secret.startsWith("gsk_")) return "groq";
  if (["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"].some((prefix) => secret.startsWith(prefix))) return "github";
  if (TELEGRAM_BOT_TOKEN_RE.test(secret)) return "telegram";
  if (secret.startsWith("sk_live_") || secret.startsWith("sk_test_")) return "stripe";
  return null;
}

export const verifierProviderDomain: Record<VerifierKind, string> = {
  anthropic: "api.anthropic.com",
  openrouter: "openrouter.ai",
  openai: "api.openai.com",
  gemini: "generativelanguage.googleapis.com",
  groq: "api.groq.com",
  github: "api.github.com",
  telegram: "api.telegram.org",
  stripe: "api.stripe.com",
};
