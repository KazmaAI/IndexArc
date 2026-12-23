import { Router } from "express";
import { addLog } from "../logs.js";
import {
  checkOllama,
  pullOllamaModel,
  resolveActiveProvider,
  generateText,
  warmOllamaLlm,
  warmOllamaEmbed,
  autoComplete,
} from "../ai/providers.js";
import { askVault } from "../services/ask.js";
import { htmlToPlainText } from "../htmlText.js";
import { wrapAsync } from "../asyncWrap.js";
import type { RouteContext } from "./types.js";
import { validateBody } from "../request-body.js";
import { BODIES } from "./bodies.js";

const GUARD_STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "is", "are", "was", "were", "in", "on", "for", "with",
  "في", "من", "إلى", "على", "أن", "هذا", "هذه", "ما", "لا",
]);

function guardTokens(normalized: string): string[] {
  return normalized.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Audit 7.4 overlap rule: exact-substring containment alone is bypassed by
 * mutating or reordering an excerpt. Block when the request shares enough
 * distinctive tokens with a protected note (either side's containment ≥
 * 0.6, at least 3 shared tokens, at least 2 of them distinctive), or when
 * word-bigram shingles overlap that strongly. RESIDUAL: a client-side text
 * guard cannot be adversarially proof — paraphrase below these thresholds
 * (or <3 shared tokens) passes; the tab_id path and locked fail-closed
 * remain the hard boundaries.
 */
function tokenOverlapBlocks(requestTokens: string[], protectedTokens: string[]): boolean {
  if (requestTokens.length === 0 || protectedTokens.length === 0) return false;
  const protectedSet = new Set(protectedTokens);
  const requestSet = new Set(requestTokens);
  let shared = 0;
  let distinctive = 0;
  for (const tok of requestSet) {
    if (!protectedSet.has(tok)) continue;
    shared++;
    if (tok.length >= 4 && !GUARD_STOPWORDS.has(tok)) distinctive++;
  }
  if (shared >= 3 && distinctive >= 2) {
    const containment = Math.max(shared / requestSet.size, shared / protectedSet.size);
    if (containment >= 0.6) return true;
  }
  // Bigram shingles catch lightly-edited long excerpts with precision.
  const bigrams = (toks: string[]) => {
    const out = new Set<string>();
    for (let i = 0; i + 1 < toks.length; i++) out.add(`${toks[i]} ${toks[i + 1]}`);
    return out;
  };
  const reqBi = bigrams(requestTokens);
  const protBi = bigrams(protectedTokens);
  if (reqBi.size >= 2 && protBi.size >= 2) {
    let both = 0;
    for (const b of reqBi) if (protBi.has(b)) both++;
    if (both >= 2 && both / Math.min(reqBi.size, protBi.size) >= 0.6) return true;
  }
  return false;
}

export function protectedAiGuard(store: RouteContext["store"], tabId: unknown, text?: unknown): boolean {
  if (store.isLocked()) return true; // fail-closed while locked
  const tabs: any[] = (store as any).peekScratchpadTabs?.() || [];
  const protectedTabs = tabs.filter((t: any) => t.protected);
  if (typeof tabId === "string" && tabId) {
    if (protectedTabs.some((t: any) => t.id === tabId)) return true;
  }
  const needle = typeof text === "string" ? normalize(text) : "";
  if (needle.length < 12) return false; // too short to attribute to a note
  const requestTokens = guardTokens(needle);
  return protectedTabs.some((t: any) => {
    const protectedContent = normalize(String(t.content ?? ""));
    if (!protectedContent) return false;
    return (
      (needle.length >= 12 && protectedContent.includes(needle)) ||
      (protectedContent.length >= 12 && needle.includes(protectedContent)) ||
      tokenOverlapBlocks(requestTokens, guardTokens(protectedContent))
    );
  });
}

const normalize = (s: string) => htmlToPlainText(s).replace(/\s+/g, " ").trim().toLowerCase();

export function aiRoutes(ctx: RouteContext) {
  const r = Router();
  const { store } = ctx;

  r.get("/status", wrapAsync(async (_req, res) => {
    const settings = store.getSettings();
    const ollama = await checkOllama(settings);
    const active = await resolveActiveProvider(settings);
    // A locked (encrypted) vault must not 500 this endpoint: the SetupChecker
    // and health UI poll it continuously, and a 500 here used to masquerade
    // as "AI offline" while hiding the real problem (locked/empty vault).
    let stats = {
      total_saved: 0,
      needs_attention: 0,
      total_commands: 0,
      total_notes: 0,
      total_secrets: 0,
      total_unknown: 0,
      total: 0,
    };
    let is_locked = false;
    let encryption_enabled = false;
    try {
      encryption_enabled = store.isEncryptionEnabled();
    } catch {
      encryption_enabled = false;
    }
    try {
      is_locked = store.isLocked();
    } catch {
      is_locked = false;
    }
    if (!is_locked) {
      try {
        stats = store.stats();
      } catch {
        // unreadable vault (e.g. quarantined corrupt file) → report zeros;
        // /api/health + /api/integrity carry the detailed diagnosis.
      }
    }
    res.json({
      portable_root: ctx.paths.root,
      ai_provider: settings.ai_provider,
      active_provider: active === "heuristic" ? "heuristic" : active,
      is_ollama_online: ollama.online,
      ollama_models: ollama.models,
      is_gemini_configured: !!settings.gemini_api_key,
      is_locked,
      encryption_enabled,
      stats: {
        total_saved: stats.total_saved,
        needs_attention: stats.needs_attention,
        total_commands: stats.total_commands,
        total_notes: stats.total_notes,
        total_secrets: stats.total_secrets,
        total_unknown: (stats as { total_unknown?: number }).total_unknown ?? 0,
        total: (stats as { total?: number }).total ?? stats.total_saved + stats.needs_attention,
      },
    });
  }));

  // AI-content gate: if the request names a protected note, refuse to send
  // its content to any AI provider. While the vault is LOCKED the tab list
  // reads as empty, so `protected` would be unknowable — fail CLOSED (refuse)
  // instead of silently treating a possibly-protected note as unprotected.
  // Uses a read-only accessor: getScratchpad() can perform archive-migration
  // writes as a side effect, inappropriate for an authz check.
  // The tab_id is client-supplied: omitting it must not skip the check. Text
  // that appears in any protected note is refused whatever tab it claims.

  r.post("/proofread", validateBody(BODIES.ai["POST /proofread"]), async (req, res) => {
    const text = String(req.body?.text ?? "").trim();
    if (!text) return res.status(400).json({ error: "Text is required" });
    if (protectedAiGuard(store, req.body?.tab_id, text)) {
      return res.status(423).json({ error: "This note is protected from AI processing" });
    }
    try {
      const settings = store.getSettings();
      const system = "You are an expert bilingual proofreader (Arabic and English). Meticulously correct spelling, grammar, and punctuation errors in the provided text while strictly maintaining markdown formatting, code blocks, technical terms, and original tone. Do not add any conversational filler, explanations, or quotes around the output. Return ONLY the corrected text.";

      const gen = await generateText(settings, text, system);
      if (gen && gen.text && gen.text.trim()) {
        return res.json({ corrected: gen.text.trim(), mode: "ai", provider_used: gen.provider_used });
      }

      // Local Proofread Fallback (CSpell Trie Engine)
      addLog("PROOFREAD", "AI unavailable or returned empty text. Falling back to local CSpell Trie proofreader.");
      const tokens = text.split(/(\s+|[^\w\u0600-\u06FF\u0750-\u077F]+)/);
      let localCorrected = "";
      const sp = ctx.spellcheck;
      // Bounded: one engine round-trip per misspelling — a whole 2 MB note
      // would otherwise take minutes of serial awaits.
      const MAX_PROOFREAD_TOKENS = 800;
      let tokenCount = 0;
      for (const token of tokens) {
        if (!token || /^\s+$/.test(token) || token.length <= 1 || /^[^\w\u0600-\u06FF\u0750-\u077F]+$/.test(token)) {
          localCorrected += token;
          continue;
        }
        if (++tokenCount > MAX_PROOFREAD_TOKENS) {
          localCorrected += token; // beyond the budget: pass through unchanged
          continue;
        }
        if (sp?.isArabicToken(token)) {
          if (!(await sp.checkArabicWord(token, sp.arSpell))) {
            const sugs = await sp.suggestArabicWord(token, sp.arSpell, 1);
            localCorrected += (sugs && sugs[0]) ? sugs[0] : token;
          } else {
            localCorrected += token;
          }
        } else if (sp?.isLatinToken(token)) {
          if (!(await sp.checkEnglishWord(token, sp.enSpell))) {
            const sugs = await sp.suggestEnglishWord(token, sp.enSpell, 1);
            localCorrected += (sugs && sugs[0]) ? sugs[0] : token;
          } else {
            localCorrected += token;
          }
        } else {
          localCorrected += token;
        }
      }

      res.json({ corrected: localCorrected || text, mode: "local" });
    } catch (e: any) {
      addLog("PROOFREAD", `Failed: ${e.message}`);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  r.post("/autocomplete", validateBody(BODIES.ai["POST /autocomplete"]), async (req, res) => {
    const prefix = String(req.body?.prefix ?? "").trim();
    // Clamp: `Number(x) || 64` passes negatives/floats through to providers.
    const maxTokens = Math.max(1, Math.min(512, Math.floor(Number(req.body?.maxTokens) || 64)));
    if (!prefix) {
      return res.json({ completion: "", done: true });
    }
    if (protectedAiGuard(store, req.body?.tab_id, prefix)) {
      return res.json({ completion: "", done: true });
    }
    try {
      const settings = store.getSettings();
      const completion = await autoComplete(settings, prefix, maxTokens);
      if (completion && completion.trim() && completion.trim() !== prefix.trim()) {
        res.json({ completion, done: false });
      } else {
        res.json({ completion: "", done: true });
      }
    } catch (e: any) {
      addLog("AUTOCOMPLETE", `Failed: ${e.message}`);
      res.json({ completion: "", done: true });
    }
  });

  // NOTE: the old `GET /ollama/models` duplicate was removed (audit AUD-022)
  // — `/status` already returns `ollama_models` and nothing called this.

  r.post("/ollama/ensure", validateBody(BODIES.ai["POST /ollama/ensure"]), wrapAsync(async (_req, res) => {
    // Multi-GB downloads are not something a token-holder may start before
    // the user has even unlocked (R4 route-matrix finding).
    if (store.isLocked()) return res.status(423).json({ error: "Vault is locked" });
    const s = store.getSettings();
    const ollama = await checkOllama(s);
    if (!ollama.online) return res.status(503).json({ error: "Ollama is not running" });
    const required = [s.ollama_llm_model, s.ollama_embed_model];
    // Exact-tag presence: a family-prefix match (qwen2.5:0.5b satisfying
    // qwen2.5:7b) used to skip the pull and silently warm the wrong variant.
    const missing: string[] = [];
    for (const model of required) {
      if (!model) continue;
      if (!ollama.models.some((m) => m === model)) {
        addLog("OLLAMA", `Pulling model ${model}…`);
        const pulled = await pullOllamaModel(s, model, (p) => addLog("OLLAMA", p));
        if (!pulled) missing.push(model);
      }
    }
    const warmed = await warmOllamaLlm(s);
    const embedWarmed =
      s.ollama_embed_model && s.ollama_embed_model !== s.ollama_llm_model
        ? await warmOllamaEmbed(s)
        : warmed;
    const updated = await checkOllama(s);
    // Honest status: a failed multi-GB pull used to report plain "success".
    res.status(missing.length ? 207 : 200).json({
      status: missing.length ? "partial" : "success",
      missing,
      models: updated.models,
      llm_loaded: warmed,
      embed_loaded: embedWarmed,
    });
  }));

  r.post("/ollama/warm", validateBody(BODIES.ai["POST /ollama/warm"]), wrapAsync(async (_req, res) => {
    const s = store.getSettings();
    const ollama = await checkOllama(s, true);
    if (!ollama.online) {
      return res
        .status(503)
        .json({ error: "Ollama is not running. Please launch Ollama on your desktop first." });
    }

    if (!ollama.models || ollama.models.length === 0) {
      return res
        .status(400)
        .json({ error: "No installed models found in Ollama. Please run 'ollama pull <model>' first." });
    }

    let targetLlm = s.ollama_llm_model;
    if (!targetLlm || !ollama.models.some((m) => m === targetLlm || m.startsWith(targetLlm) || targetLlm.startsWith(m))) {
      targetLlm = ollama.models[0];
    }

    let targetEmbed = s.ollama_embed_model;
    if (!targetEmbed || !ollama.models.some((m) => m === targetEmbed || m.startsWith(targetEmbed) || targetEmbed.startsWith(m))) {
      targetEmbed = targetLlm;
    }

    const settingsToWarm = { ...s, ollama_llm_model: targetLlm, ollama_embed_model: targetEmbed };
    const ok = await warmOllamaLlm(settingsToWarm);
    const embedOk =
      targetEmbed && targetEmbed !== targetLlm
        ? await warmOllamaEmbed(settingsToWarm)
        : ok;

    if (!ok && !embedOk) {
      return res.status(500).json({
        error: `Could not load Ollama model '${targetLlm}'. Check if Ollama service is responsive.`,
      });
    }

    res.json({
      status: "success",
      model: targetLlm,
      embed_model: targetEmbed,
      embed_loaded: embedOk,
    });
  }));

  r.post("/ask", validateBody(BODIES.ai["POST /ask"]), async (req, res) => {
    const query = String(req.body?.query ?? "").trim();
    if (!query) return res.status(400).json({ error: "Query is required" });
    if (protectedAiGuard(store, req.body?.tab_id, query)) {
      return res.status(423).json({ error: "This note is protected from AI processing" });
    }
    try {
      const result = await askVault(
        store,
        store.getSettings(),
        query,
        Math.max(1, Math.min(100, Math.floor(Number(req.body?.limit) || 12)))
      );
      res.json(result);
    } catch (e: any) {
      // The message only: a query can quote a secret, so it is never logged.
      addLog("ERROR", `POST /api/ask → ${e?.message || e}`);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  r.post("/rewrite", validateBody(BODIES.ai["POST /rewrite"]), async (req, res) => {
    if (protectedAiGuard(store, req.body?.tab_id, String(req.body?.text ?? ""))) {
      return res.status(423).json({ error: "This note is protected from AI processing" });
    }
    const text = String(req.body?.text ?? "").trim();
    const style = String(req.body?.style ?? "professional") as
      | "human"
      | "professional"
      | "technical"
      | "concise"
      | "formal"
      | "casual";
    if (!text) return res.status(400).json({ error: "Text is required" });

    const stylePrompts: Record<string, string> = {
      human: "Rewrite the following text to sound natural, warm, and conversational — like a real person wrote it. Avoid robotic phrasing. Keep the meaning intact but make it flow naturally.",
      professional: "Rewrite the following text in a professional, polished tone suitable for business communication. Be clear, confident, and concise.",
      technical: "Rewrite the following text in a precise technical style. Use exact terminology, be concise, and prioritize clarity over flair.",
      concise: "Rewrite the following text to be as short and clear as possible. Remove all fluff, redundancy, and unnecessary words while keeping the core meaning.",
      formal: "Rewrite the following text in formal, academic-style language. Use proper grammar, avoid contractions, and maintain a serious tone.",
      casual: "Rewrite the following text in a relaxed, casual tone. Use friendly language, contractions, and a conversational feel.",
    };

    const systemPrompt = stylePrompts[style] ?? stylePrompts.professional;

    try {
      const result = await generateText(store.getSettings(), text, systemPrompt);
      if (!result) {
        return res.status(503).json({
          error: "No AI provider available for rewriting. Configure Ollama or Gemini in Settings.",
        });
      }
      res.json({
        original: text,
        rewritten: result.text,
        style,
        provider_used: result.provider_used,
      });
    } catch (e: any) {
      addLog("REWRITE", `Rewrite failed: ${e.message}`);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  return r;
}
