import type { TranslationDict } from "../utils/i18n";

/**
 * Name of one health check in the interface language. The server sends English
 * labels with a stable id; an id this build does not know keeps its label.
 */
const KEYS: Record<string, keyof TranslationDict> = {
  "server": "health_item_server",
  "data-writable": "health_item_data_writable",
  "vault-unlocked": "health_item_vault_unlocked",
  "vault-entries": "health_item_vault_entries",
  "wrong-folder": "health_item_wrong_folder",
  "scratchpad": "health_item_scratchpad",
  "archive-integrity": "health_item_archive_integrity",
  "integrity": "health_item_integrity",
  "quarantined": "health_item_quarantined",
  "backups": "health_item_backups",
  "ollama": "health_item_ollama",
};

export function healthLabel(check: { id: string; label: string }, t: (key: keyof TranslationDict) => string): string {
  const key = Object.prototype.hasOwnProperty.call(KEYS, check.id) ? KEYS[check.id] : undefined;
  return key ? t(key) : check.label;
}
