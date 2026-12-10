/** Freeform type string — not a closed enum */
export type EntryStatus =
  | "saved"
  | "needs_name"
  | "needs_type"
  | "needs_review";

export interface VaultEntry {
  id: string;
  /** The important extracted value */
  value: string;
  /** Freeform type e.g. "telegram user id", "Hermes profile id" */
  type: string;
  /** Required for secrets/tokens/ids — always named when saved */
  name: string;
  /** Original fragment from paste */
  raw_fragment: string;
  /** Full original paste session id for grouping multi-extract */
  paste_id?: string;
  labels: string[];
  /** Normalized aliases for bilingual / fuzzy type match */
  type_aliases: string[];
  status: EntryStatus;
  /** note | command | secret — coarse family for UI */
  family: "secret" | "command" | "note" | "unknown";
  created_at: string;
  updated_at: string;
  notes?: string;
  /** Origin file when extracted from folder scan */
  source_file?: string;
  /** Secret hygiene (R6.3): when the credential stops working (ISO date). */
  expires_at?: string;
  /** Rotation reminder interval in days. */
  rotate_every_days?: number;
  /** Last time the user marked it rotated (defaults to created_at). */
  last_rotated_at?: string;
  /** Application this entry belongs to (shared/apps.ts). */
  app?: string;
  /** Environment within the application, e.g. "Production". */
  env?: string;
}

export interface VectorChunk {
  id: string;
  entry_id: string;
  text: string;
  embedding: number[] | null;
  /** "<provider>:<model>" that produced `embedding` (absent on pre-R1.4 vectors). */
  embed_model?: string;
  metadata: {
    name: string;
    type: string;
    family: string;
    value_preview: string;
  };
}

export type AIProviderMode =
  | "auto"
  | "local"
  | "api"
  | "openai"
  | "groq"
  | "openrouter"
  | "anthropic"
  | "local_openai";

export interface AppSettings {
  ai_provider: AIProviderMode;
  ollama_base_url: string;
  ollama_llm_model: string;
  ollama_embed_model: string;
  gemini_api_key: string;
  gemini_llm_model: string;
  gemini_embed_model: string;
  openai_api_key: string;
  openai_llm_model: string;
  groq_api_key: string;
  groq_llm_model: string;
  openrouter_api_key: string;
  openrouter_llm_model: string;
  anthropic_api_key: string;
  anthropic_llm_model: string;
  local_openai_base_url: string;
  local_openai_api_key: string;
  local_openai_llm_model: string;
  local_openai_embed_model: string;
  ui_language: "en" | "ar";
  font_size_en: number;
  font_size_ar: number;
  bind_host: string;
  port: number;
  enable_live_spellcheck?: boolean;
  /** Auto-lock the vault after N minutes of inactivity (0 = disabled). */
  auto_lock_minutes?: number;
  /** Lock when the app window is minimized/hidden. */
  lock_on_minimize?: boolean;
  /** Seconds before a copied secret is wiped from the clipboard (0 = never). */
  clipboard_clear_seconds?: number;
  /** Desktop only: check GitHub Releases for a new version at startup (opt-in egress). */
  update_check_on_start?: boolean;
  /** Opt-in: keep a redacted local log of crashes for the diagnostics export (R5). */
  crash_reports_enabled?: boolean;
  /** Ask Windows to offer IndexArc for this extension. Off until the user turns it on. */
  file_open_md?: boolean;
  file_open_txt?: boolean;
  file_open_json?: boolean;
  file_open_yaml?: boolean;
  file_open_data?: boolean;
  file_open_pdf?: boolean;
  file_open_doc?: boolean;
  file_open_sheet?: boolean;
  enable_ai_proofreader?: boolean;
  /**
   * EGRESS CONSENT (audit H2): cloud AI providers (Gemini/OpenAI/Groq/
   * OpenRouter/Anthropic, or any non-loopback custom endpoint) stay DISABLED
   * until the user explicitly opts in. Local providers (Ollama, loopback
   * LM Studio) never require consent — data stays on the machine.
   */
  ai_cloud_consent?: boolean;
  /** Public LanguageTool API sends note words to languagetool.org — opt-in. */
  languagetool_enabled?: boolean;
  // Per-provider selection for flexible model mixing (LM Studio + Ollama + etc)
  llm_provider_override?: "local" | "api" | "openai" | "groq" | "openrouter" | "anthropic" | "local_openai" | "heuristic";
  embed_provider_override?: "local" | "api" | "openai" | "local_openai";
}

export const DEFAULT_SETTINGS: AppSettings = {
  ai_provider: "auto",
  ollama_base_url: "http://127.0.0.1:11434",
  ollama_llm_model: "qwen2.5:7b",
  ollama_embed_model: "bge-m3",
  gemini_api_key: "",
  gemini_llm_model: "gemini-2.0-flash",
  gemini_embed_model: "text-embedding-004",
  openai_api_key: "",
  openai_llm_model: "gpt-4o-mini",
  groq_api_key: "",
  groq_llm_model: "llama-3.3-70b-versatile",
  openrouter_api_key: "",
  openrouter_llm_model: "meta-llama/llama-3.3-70b-instruct",
  anthropic_api_key: "",
  anthropic_llm_model: "claude-3-5-haiku-latest",
  local_openai_base_url: "http://127.0.0.1:1234/v1",
  local_openai_api_key: "",
  local_openai_llm_model: "meta-llama-3-8b-instruct",
  local_openai_embed_model: "bge-m3",
  ui_language: "en",
  font_size_en: 14,
  font_size_ar: 16,
  bind_host: "127.0.0.1",
  port: 3000,
  enable_live_spellcheck: true,
  auto_lock_minutes: 5,
  lock_on_minimize: false,
  clipboard_clear_seconds: 45,
  update_check_on_start: false,
  crash_reports_enabled: false,
  file_open_md: false,
  file_open_txt: false,
  file_open_json: false,
  file_open_yaml: false,
  file_open_data: false,
  file_open_pdf: false,
  file_open_doc: false,
  file_open_sheet: false,
  enable_ai_proofreader: true,
  ai_cloud_consent: false,
  languagetool_enabled: false,
  llm_provider_override: undefined as "local" | "api" | "openai" | "groq" | "openrouter" | "anthropic" | "local_openai" | "heuristic" | undefined,
  embed_provider_override: undefined as "local" | "api" | "openai" | "local_openai" | undefined,
};

export interface AnalyzeCandidate {
  temp_id: string;
  value: string;
  type: string;
  name: string;
  raw_fragment: string;
  labels: string[];
  type_aliases: string[];
  family: "secret" | "command" | "note" | "unknown";
  confidence: number;
  /** Why it needs user input */
  needs_type: boolean;
  needs_name: boolean;
  ready: boolean;
  model_notes?: string;
  /** Absolute path of source file when from folder scan */
  source_file?: string;
  source_name?: string;
  /** User decision in a scan review session */
  decision?: "pending" | "save" | "park" | "discard";
}

export interface SkippedFile {
  path: string;
  name: string;
  reason: string;
}

export interface ProcessedFile {
  path: string;
  name: string;
  size: number;
  candidates_found: number;
  ready: number;
  needs_review: number;
}

export interface FolderScanSummary {
  folder_path: string;
  files_found: number;
  files_processed: number;
  files_skipped: number;
  candidates_total: number;
  candidates_ready: number;
  candidates_needs_review: number;
  candidates_discarded: number;
  provider_used: string;
  duration_ms: number;
}

export interface FolderScanSession {
  id: string;
  folder_path: string;
  created_at: string;
  updated_at: string;
  status: "review" | "committing" | "committed" | "discarded";
  watching: boolean;
  summary: FolderScanSummary;
  processed_files: ProcessedFile[];
  skipped_files: SkippedFile[];
  candidates: AnalyzeCandidate[];
  brief: string;
  /** Audit 8.5: temp_ids already saved by a (possibly failed) apply — retries skip them. */
  applied_temp_ids?: string[];
}

export interface WatchedFolder {
  id: string;
  path: string;
  watching: boolean;
  last_scan_id?: string;
  last_scan_at?: string;
  created_at: string;
}

export interface AnalyzeResult {
  paste_id: string;
  raw_paste: string;
  candidates: AnalyzeCandidate[];
  provider_used: string;
}

export interface AskResultItem {
  entry: VaultEntry;
  score: number;
  match_reason: string;
}

export interface SystemStatus {
  portable_root: string;
  ai_provider: AIProviderMode;
  active_provider: "local" | "api" | "heuristic" | "none";
  is_ollama_online: boolean;
  ollama_models: string[];
  is_gemini_configured: boolean;
  stats: {
    total_saved: number;
    needs_attention: number;
    total_commands: number;
    total_notes: number;
    total_secrets: number;
    total_unknown: number;
  };
}
