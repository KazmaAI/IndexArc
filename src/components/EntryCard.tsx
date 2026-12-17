import React, { useState } from "react";
import { copyTextToClipboard } from "../lib/clipboard";
import { Trash2, Edit3, Copy, Check, Maximize2, FileText, KeyRound, Terminal, Compass, Eye, EyeOff } from "lucide-react";
import { VaultEntry, Settings } from "../types";
import { getTranslation } from "../utils/i18n";
import { isArabicText } from "../utils";
import { verifierKindForSecret, verifierProviderDomain } from "../../shared/secretVerify";

interface EntryCardProps {
  entry: VaultEntry;
  onOpenClarify: (entry: VaultEntry) => void;
  onDeleteEntry: (id: string) => Promise<void>;
  onOpenDetail?: (entry: VaultEntry) => void;
  settings: Settings | null;
  viewMode?: "list" | "grid";
  score?: number;
  reason?: string;
}

export const EntryCard: React.FC<EntryCardProps> = ({
  entry,
  onOpenClarify,
  onDeleteEntry,
  onOpenDetail,
  settings,
  viewMode = "list",
  score,
  reason,
}) => {
  const t = (key: Parameters<typeof getTranslation>[1]) => getTranslation(settings, key);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [verification, setVerification] = useState<{ state: "idle" | "testing" | "valid" | "invalid" | "network" | "error"; status?: number }>({ state: "idle" });

  const isScratchpad = entry.source_file === "scratchpad";
  const isNote = entry.family === "note";
  const isSecret = entry.family === "secret" || entry.family === "unknown";
  const isCmd = entry.family === "command";
  const isArName = isArabicText(entry.name);

  // Notes show entry.notes or value
  const noteBody = entry.notes && entry.notes.trim() ? entry.notes : entry.value;
  const isArVal = isArabicText(isNote ? noteBody : entry.value);

  const charCount = noteBody.length;
  const wordCount = noteBody.trim().split(/\s+/).filter(Boolean).length;

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    // copied reflects REAL success — a silent clipboard failure must not
    // show a checkmark (this button used to lie in packaged builds).
    setCopied(await copyTextToClipboard(isNote ? noteBody : entry.value, { sensitive: !isNote }));
    setTimeout(() => setCopied(false), 1500);
  };

  const verifierKind = verifierKindForSecret(entry.value);
  const verifierDomain = verifierKind ? verifierProviderDomain[verifierKind] : "";
  const handleVerify = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!verifierKind || verification.state === "testing") return;
    setVerification({ state: "testing" });
    try {
      const response = await fetch(`/api/entries/${encodeURIComponent(entry.id)}/verify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await response.json().catch(() => ({})) as { valid?: boolean; network_error?: boolean; status?: number; testable?: boolean };
      if (response.status === 423 || response.status === 401) setVerification({ state: "error" });
      else if (response.status === 429) setVerification({ state: "error", status: 429 });
      else if (!response.ok || !data.testable) setVerification({ state: "error" });
      else if (data.network_error) setVerification({ state: "network" });
      else if (data.valid) setVerification({ state: "valid" });
      else setVerification({ state: "invalid", status: data.status });
    } catch { setVerification({ state: "network" }); }
  };

  const cardInteraction = isNote
    ? {
        role: "button" as const,
        tabIndex: 0,
        onClick: () => onOpenDetail?.(entry),
        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenDetail?.(entry);
          }
        },
      }
    : {};

  return (
    <div
      {...cardInteraction}
      className={`rounded-xl p-3.5 flex flex-col justify-between gap-3 group transition-all cursor-pointer hover:border-[var(--accent-bright)] hover:shadow-lg ${
        viewMode === "grid" ? "h-full min-h-[160px]" : ""
      }`}
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        backdropFilter: "blur(10px)",
      }}
    >
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="p-1.5 rounded-lg shrink-0"
            style={{
              background: isNote
                ? "var(--accent-bg)"
                : isSecret
                ? "var(--amber-bg)"
                : isCmd
                ? "rgba(34, 211, 238, 0.1)"
                : "var(--bg-input)",
              color: isNote
                ? "var(--accent-bright)"
                : isSecret
                ? "var(--amber)"
                : isCmd
                ? "var(--cyan)"
                : "var(--text-muted)",
            }}
          >
            {isNote && <FileText className="w-4 h-4" />}
            {isSecret && <KeyRound className="w-4 h-4" />}
            {isCmd && <Terminal className="w-4 h-4" />}
            {!isNote && !isSecret && !isCmd && <Compass className="w-4 h-4" />}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase font-semibold" style={{ color: "var(--text-muted)" }}>
                {entry.type}
              </span>
              <span
                className={`text-xs font-semibold truncate ${isArName ? "font-arabic ar-text" : ""}`}
                dir={isArName ? "rtl" : "auto"}
                lang={isArName ? "ar" : undefined}
                style={{ color: "var(--text)" }}
              >
                {entry.name}
              </span>
              {isScratchpad && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded font-medium"
                  style={{ color: "var(--accent-bright)", background: "var(--accent-bg)" }}
                >
                  {entry.notes === "archived" ? t("scratchpad_archived") : t("tab_scratchpad")}
                </span>
              )}
            </div>
            {isNote && (
              <div className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                {wordCount} {t("note_words")} • {charCount} {t("chars_unit")}
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div
          role="presentation"
          className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
          onClick={(e) => e.stopPropagation()}
        >
          {isSecret && (
            <button
              type="button"
              onClick={() => setRevealed(!revealed)}
              className="p-1.5 rounded-lg transition-all"
              style={{ color: revealed ? "var(--amber)" : "var(--text-muted)", background: "var(--bg-input)" }}
              title={revealed ? t("entry_hide_value") : t("entry_reveal_value")}
            >
              {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          )}

          {isNote && onOpenDetail && (
            <button
              type="button"
              onClick={() => onOpenDetail(entry)}
              className="p-1.5 rounded-lg transition-all hover:scale-105"
              style={{ color: "var(--accent-bright)", background: "var(--accent-bg)" }}
              title={t("entry_open_full_note")}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="p-1.5 rounded-lg transition-all"
            style={{ color: copied ? "var(--emerald)" : "var(--text-muted)", background: "var(--bg-input)" }}
            title={copied ? t("copied_bang") : t("copy")}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          </button>

          {verifierKind && (
            <button type="button" onClick={handleVerify} disabled={verification.state === "testing"} className="px-1.5 py-1 rounded-lg text-[10px]" title={`Only on click: verify this secret against ${verifierDomain}`}>
              Test
            </button>
          )}

          {!isScratchpad && (
            <button
              type="button"
              onClick={() => onOpenClarify(entry)}
              className="p-1.5 rounded-lg transition-all"
              style={{ color: "var(--cyan)", background: "var(--bg-input)" }}
              title={t("identify")}
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}

          {!isScratchpad && (
            <button
              type="button"
              onClick={() => onDeleteEntry(entry.id)}
              className="p-1.5 rounded-lg transition-all"
              style={{ color: "var(--danger)", background: "var(--bg-input)" }}
              title={t("hide")}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {verifierKind && verification.state !== "idle" && (
        <div className="mt-1 text-[10px]" aria-live="polite" style={{ color: verification.state === "valid" ? "var(--emerald)" : verification.state === "testing" ? "var(--text-muted)" : "var(--danger)" }}>
          {verification.state === "testing" ? "Testing…" : null}
          {verification.state === "valid" ? "Valid" : null}
          {verification.state === "invalid" ? `Invalid${verification.status === 401 ? " (401)" : verification.status ? ` (${verification.status})` : ""}` : null}
          {verification.state === "network" ? "Network Error" : null}
          {verification.state === "error" ? `Could not verify${verification.status === 429 ? " (rate limited)" : ""}` : null}
        </div>
      )}

      {/* Note or Key Value Preview */}
      <div className="mt-2">
        {isNote ? (
          <div
            className={`text-xs leading-relaxed select-text whitespace-pre-wrap break-words max-h-24 overflow-hidden text-ellipsis ${
              isArVal ? "font-arabic ar-text" : ""
            }`}
            dir="auto"
            lang={isArVal ? "ar" : undefined}
            style={{ color: "var(--text-dim)" }}
          >
            {noteBody.length > 220 ? noteBody.slice(0, 220) + "..." : noteBody}
          </div>
        ) : isSecret && !revealed ? (
          <button
            type="button"
            className="text-left text-[11px] font-mono tracking-widest cursor-pointer select-none py-0.5"
            onClick={(e) => { e.stopPropagation(); setRevealed(true); }}
            style={{ color: "var(--text-muted)" }}
            title={t("entry_click_to_reveal")}
          >
            ••••••••••••••••••••••••
          </button>
        ) : (
          <div
            className={`text-[11px] whitespace-pre-wrap break-all select-text ${isArVal ? "font-arabic ar-text" : ""}`}
            dir={isArVal ? "rtl" : "auto"}
            lang={isArVal ? "ar" : undefined}
            style={{ color: isSecret ? "var(--amber)" : isCmd ? "var(--cyan)" : "var(--emerald)", fontFamily: isArVal ? "var(--font-arabic)" : "var(--font-mono)" }}
          >
            {entry.value}
          </div>
        )}
      </div>
    </div>
  );
};
