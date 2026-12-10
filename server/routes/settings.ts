import { Router } from "express";
import { addLog, getLogs } from "../logs.js";
import { sendSSE } from "./sse.js";
import { isHttpUrl } from "../validate.js";
import { reindexAllEntries } from "../services/vault.js";
import type { RouteContext } from "./types.js";
import { validateBody } from "../request-body.js";
import { BODIES } from "./bodies.js";
import { endpointLoopbackOrConfigured, isHosted } from "../hosted.js";
import { providerBaseProblem } from "../ai/adapters/net.js";

// API keys are write-only: they are accepted by POST and never returned.
// GET responses carry `*_api_key_configured` booleans instead.
const KEY_FIELDS = [
  "gemini_api_key",
  "openai_api_key",
  "groq_api_key",
  "openrouter_api_key",
  "anthropic_api_key",
  "local_openai_api_key",
] as const;

function maskSettings(s: object): Record<string, unknown> {
  const src = s as Record<string, unknown>;
  const out: Record<string, unknown> = { ...src };
  for (const k of KEY_FIELDS) {
    out[`${k}_configured`] = Boolean(src[k]);
    out[k] = "";
  }
  return out;
}

export function settingsRoutes(ctx: RouteContext) {
  const r = Router();
  const { store, audit } = ctx;

  r.get("/logs", (_req, res) => res.json(getLogs()));

  r.get("/settings", (_req, res) => {
    res.json(maskSettings(store.getSettings()));
  });

  r.post("/settings", validateBody(BODIES.settings["POST /settings"]), (req, res) => {
    const body = req.body || {};
    const allowed: (keyof ReturnType<typeof store.getSettings>)[] = [
      "ai_provider",
      "ollama_base_url",
      "ollama_llm_model",
      "ollama_embed_model",
      "gemini_api_key",
      "gemini_llm_model",
      "gemini_embed_model",
      "openai_api_key",
      "openai_llm_model",
      "groq_api_key",
      "groq_llm_model",
      "openrouter_api_key",
      "openrouter_llm_model",
      "anthropic_api_key",
      "anthropic_llm_model",
      "local_openai_base_url",
      "local_openai_api_key",
      "local_openai_llm_model",
      "local_openai_embed_model",
      "ui_language",
      "font_size_en",
      "font_size_ar",
      "enable_live_spellcheck",
      "enable_ai_proofreader",
      "auto_lock_minutes",
      "lock_on_minimize",
      "clipboard_clear_seconds",
      "update_check_on_start",
      "crash_reports_enabled",
      "file_open_md",
      "file_open_txt",
      "file_open_json",
      "file_open_yaml",
      "file_open_data",
      "file_open_pdf",
      "file_open_doc",
      "file_open_sheet",
      "ai_cloud_consent",
      "languagetool_enabled",
      "llm_provider_override",
      "embed_provider_override",
    ];
    // While locked only cosmetic fields may change (lock screen language and
    // font size). Anything else — consent, endpoints, providers, keys — could
    // otherwise be re-pointed by any token-holder before the user unlocks,
    // and the next paste would go wherever it says (R4 route-matrix finding).
    const LOCKED_OK = new Set(["ui_language", "font_size_en", "font_size_ar"]);
    if (store.isLocked()) {
      const blocked = Object.keys(body).filter((k) => (allowed as string[]).includes(k) && !LOCKED_OK.has(k));
      if (blocked.length) {
        return res.status(423).json({ error: `Vault is locked — unlock to change: ${blocked.join(", ")}` });
      }
    }
    const patch: Record<string, unknown> = {};
    for (const k of allowed) {
      if (body[k] === undefined) continue;
      // Key fields are write-only and sticky: an empty string means "keep the
      // stored key" so masked responses round-tripping through the client can
      // never wipe a saved key.
      if ((KEY_FIELDS as readonly string[]).includes(k) && String(body[k]).trim() === "") continue;
      patch[k] = body[k];
    }
    // Egress flags are strictly boolean — never trust whatever shape arrives.
    for (const k of ["ai_cloud_consent", "languagetool_enabled", "enable_live_spellcheck", "enable_ai_proofreader", "lock_on_minimize", "update_check_on_start", "crash_reports_enabled", "file_open_md", "file_open_txt", "file_open_json", "file_open_yaml", "file_open_data", "file_open_pdf", "file_open_doc", "file_open_sheet"] as const) {
      if (patch[k] !== undefined) patch[k] = Boolean(patch[k]);
    }
    if (patch.clipboard_clear_seconds !== undefined) {
      const n = Number(patch.clipboard_clear_seconds);
      if (!Number.isFinite(n) || n < 0 || n > 600) {
        return res.status(400).json({ error: "clipboard_clear_seconds must be 0-600" });
      }
      patch.clipboard_clear_seconds = Math.round(n);
    }
    if (patch.auto_lock_minutes !== undefined) {
      const n = Number(patch.auto_lock_minutes);
      if (!Number.isFinite(n) || n < 0 || n > 1440) {
        return res.status(400).json({ error: "auto_lock_minutes must be 0-1440" });
      }
      patch.auto_lock_minutes = Math.round(n);
    }
    if (
      patch.ai_provider &&
      ![
        "local",
        "api",
        "auto",
        "openai",
        "groq",
        "openrouter",
        "anthropic",
        "local_openai",
      ].includes(patch.ai_provider as string)
    ) {
      return res.status(400).json({ error: "Invalid ai_provider" });
    }
    // Base URLs become fetch targets that carry vault content — validate here
    // centrally (providers also guard defensively at call time).
    for (const k of ["ollama_base_url", "local_openai_base_url"] as const) {
      const v = patch[k];
      const kind0 = k === "ollama_base_url" ? "ollama" : "local_openai";
      // Audit 7.3: same rules as at fetch time (https off-loopback, no
      // embedded credentials, no link-local/metadata) — enforced at save.
      if (typeof v === "string" && v.trim()) {
        const problem = providerBaseProblem(v, kind0);
        if (problem) return res.status(400).json({ error: `${k}: ${problem}` });
      }
      if (isHosted()) {
        if (v !== undefined) {
          const kind = k === "ollama_base_url" ? "ollama" : "local_openai";
          if (typeof v !== "string" || !endpointLoopbackOrConfigured(v, kind)) {
            return res.status(400).json({ error: `${k} must remain on loopback or match its configured environment endpoint in HOSTED=1` });
          }
        }
      } else if (typeof v === "string" && v.trim() && !isHttpUrl(v)) {
        return res.status(400).json({ error: `${k} must be a valid http(s) URL` });
      }
    }
    // Typed/enum validation for the remaining fields (AUD brief): a bogus
    // value here used to persist and break every client on next load.
    if (patch.ui_language !== undefined && !["en", "ar"].includes(patch.ui_language as string)) {
      return res.status(400).json({ error: "ui_language must be 'en' or 'ar'" });
    }
    for (const k of ["font_size_en", "font_size_ar"] as const) {
      const v = patch[k];
      if (v !== undefined) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 8 || n > 32) {
          return res.status(400).json({ error: `${k} must be a number between 8 and 32` });
        }
        patch[k] = Math.round(n);
      }
    }
    const PROVIDER_OVERRIDES = ["local", "api", "auto", "openai", "groq", "openrouter", "anthropic", "local_openai", "heuristic", ""];
    for (const k of ["llm_provider_override", "embed_provider_override"] as const) {
      const v = patch[k];
      if (v !== undefined && !PROVIDER_OVERRIDES.includes(String(v))) {
        return res.status(400).json({ error: `${k} must be a known provider or ""` });
      }
    }
    for (const k of ["ai_provider", "ollama_llm_model", "ollama_embed_model", "gemini_llm_model", "gemini_embed_model", "openai_llm_model", "groq_llm_model", "openrouter_llm_model", "anthropic_llm_model", "local_openai_llm_model", "local_openai_embed_model"] as const) {
      const v = patch[k];
      if (v !== undefined && typeof v !== "string") {
        patch[k] = String(v);
      }
    }
    const prev = store.getSettings();
    const next = store.saveSettings(patch as Partial<ReturnType<typeof store.getSettings>>);
    // A different embedding space makes every stored vector meaningless.
    const EMBED_FIELDS = ["ai_provider", "embed_provider_override", "ollama_embed_model", "gemini_embed_model", "local_openai_embed_model", "local_openai_llm_model"] as const;
    if (EMBED_FIELDS.some((k) => patch[k] !== undefined && patch[k] !== prev[k])) {
      void reindexAllEntries(store, next);
    }
    // Keep the LanguageTool egress gate in sync with the setting (the shared
    // engine reads the env var, both in this process and in Electron main).
    process.env.INDEXARC_LT_PUBLIC = next.languagetool_enabled ? "1" : "";
    if (patch.ai_cloud_consent !== undefined) {
      addLog("SECURITY", `Cloud AI egress consent ${next.ai_cloud_consent ? "GRANTED" : "REVOKED"}.`);
      audit?.log("settings.egress_consent", next.ai_cloud_consent ? "granted" : "revoked");
    }
    audit?.log("settings.update", `fields=${Object.keys(patch).join(",")}`);
    // Log the provider mode ONLY when the patch actually changed it — an
    // unconditional line made every font-size save read as a provider switch.
    if (patch.ai_provider !== undefined) {
      addLog("SETTINGS", `Updated AI provider mode: ${next.ai_provider}`);
    }
    sendSSE("settings-changed", { ai_provider: next.ai_provider });
    res.json(maskSettings(next));
  });

  return r;
}
