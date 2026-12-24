import React, { useState, useEffect, useId, useRef } from "react";
import { copyTextToClipboard } from "../lib/clipboard";
import {
  X,
  Edit3,
  Copy,
  Check,
  Download,
  ExternalLink,
  Save,
  Clock,
  FileText,
  Type,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { VaultEntry, Settings } from "../types";
import { getTranslation } from "../utils/i18n";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { isArabicText } from "../utils";
import { sanitizeNoteHtml } from "../sanitize";
import { noteBodyToText } from "../lib/noteHtml";
import { extractCopyBlocks, extractCopyBlocksFromHtml } from "../lib/copyBlocks";
import { CopyBlocksMenu } from "./CopyBlocksMenu";
import { BlockCopyButtons } from "./BlockCopyButtons";

interface NoteDetailModalProps {
  entry: VaultEntry | null;
  isOpen: boolean;
  onClose: () => void;
  /** PATCH the entry. Resolve true on success — the modal stays in edit mode
   *  and shows an error when it resolves false or rejects. */
  onSaveEntry?: (id: string, updates: Partial<VaultEntry>) => Promise<boolean>;
  onReopenInScratchpad?: (title: string, contentHtml: string) => void;
  settings: Settings | null;
}

export const NoteDetailModal: React.FC<NoteDetailModalProps> = ({
  entry,
  isOpen,
  onClose,
  onSaveEntry,
  onReopenInScratchpad,
  settings,
}) => {
  const t = (key: Parameters<typeof getTranslation>[1]) => getTranslation(settings, key);

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [isMaximized, setIsMaximized] = useState(false);
  const richContentRef = useRef<HTMLDivElement>(null);
  const dialogRef = useDialogA11y(isOpen && !!entry, onClose);
  const titleId = useId();

  useEffect(() => {
    if (entry) {
      setEditTitle(entry.name || t("note_untitled"));
      const richContent = entry.raw_fragment || entry.notes || entry.value;
      setEditBody(richContent);
    }
  }, [entry]);

  if (!isOpen || !entry) return null;

  const richHtml = entry.raw_fragment && entry.raw_fragment.includes("<") ? sanitizeNoteHtml(entry.raw_fragment) : null;
  const plainText = entry.notes && entry.notes.trim() ? entry.notes : entry.value;
  const isArTitle = isArabicText(entry.name);
  const isArBody = isArabicText(plainText);

  // Quoted/fenced blocks, from the rich HTML when there is any, else the text.
  const htmlBlocks = richHtml ? extractCopyBlocksFromHtml(richHtml) : [];
  const copyBlocks = htmlBlocks.length ? htmlBlocks : extractCopyBlocks(plainText);

  const wordCount = plainText.trim().split(/\s+/).filter(Boolean).length;
  const charCount = plainText.length;
  const readingTime = Math.max(1, Math.ceil(wordCount / 200));

  const handleCopy = (text: string, typeLabel: string) => {
    void copyTextToClipboard(text);
    setCopiedType(typeLabel);
    setTimeout(() => setCopiedType(null), 2000);
  };

  const handleExport = (format: "md" | "txt") => {
    const filename = `${entry.name.replace(/[^a-z0-9\u0600-\u06FF]/gi, "_") || "note"}.${format}`;
    const blob = new Blob([plainText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    if (!onSaveEntry) return;
    setIsSaving(true);
    setSaveError("");
    try {
      const text = noteBodyToText(editBody);
      const ok = await onSaveEntry(entry.id, {
        name: editTitle,
        notes: text,
        value: text,
        raw_fragment: editBody,
      });
      if (ok) {
        setIsEditing(false);
      } else {
        // The App-level handler already toasted; keep a local hint too so the
        // modal explains why it stayed in edit mode.
        setSaveError(t("note_save_failed_retry"));
      }
    } catch {
      setSaveError(t("note_save_failed_retry"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleReopen = () => {
    if (onReopenInScratchpad) {
      onReopenInScratchpad(entry.name, richHtml || plainText.replace(/\n/g, "<br>"));
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md transition-all animate-fade-in">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`rounded-2xl flex flex-col min-w-0 transition-all duration-300 shadow-2xl ${
          isMaximized ? "w-[98vw] h-[96vh]" : "w-full max-w-4xl max-h-[90vh]"
        }`}
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border-glow)",
        }}
      >
        {/* Header */}
        <div
          className="p-4 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="p-2 rounded-xl shrink-0"
              style={{ background: "var(--accent-bg)", color: "var(--accent-bright)" }}
            >
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              {isEditing ? (
                <input
                  id={titleId}
                  aria-label={t("note_title_label")}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  dir="auto"
                  className="w-full px-2 py-1 rounded text-base font-semibold focus:outline-none"
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--accent-bright)",
                    color: "var(--text)",
                  }}
                />
              ) : (
                <h3
                  id={titleId}
                  className={`text-base font-semibold truncate ${
                    isArTitle ? "font-arabic ar-text" : ""
                  }`}
                  dir={isArTitle ? "rtl" : "auto"}
                  style={{ color: "var(--text)" }}
                >
                  {entry.name}
                </h3>
              )}
              <div className="flex items-center gap-3 text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                <span>{new Date(entry.created_at).toLocaleDateString()}</span>
                <span>•</span>
                <span>{wordCount} {t("note_words")}</span>
                <span>•</span>
                <span>~{readingTime} {t("note_min_read")}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsMaximized(!isMaximized)}
              className="p-2 rounded-xl transition-all hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-muted)" }}
              title={isMaximized ? t("note_restore_size") : t("note_maximize")}
              aria-label={isMaximized ? t("note_restore_size") : t("note_maximize")}
            >
              {isMaximized ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl transition-all hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-muted)" }}
              aria-label={t("close_btn")}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Action Toolbar */}
        <div
          className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs"
          style={{ background: "var(--bg-base)", borderColor: "var(--border)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {onReopenInScratchpad && (
              <button
                type="button"
                onClick={handleReopen}
                className="px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition-all"
                style={{
                  background: "var(--accent-bg)",
                  color: "var(--accent-bright)",
                  border: "1px solid var(--border-glow)",
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" /> {t("note_reopen_scratchpad")}
              </button>
            )}

            <button
              type="button"
              onClick={() => handleCopy(plainText, "text")}
              className="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all"
              style={{ background: "var(--bg-input)", color: "var(--text)", border: "1px solid var(--border)" }}
            >
              {copiedType === "text" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedType === "text" ? t("copied_bang") : t("note_copy_text")}
            </button>

            {richHtml && (
              <button
                type="button"
                onClick={() => handleCopy(richHtml, "html")}
                className="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all"
                style={{ background: "var(--bg-input)", color: "var(--text)", border: "1px solid var(--border)" }}
              >
                {copiedType === "html" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <CodeIcon className="w-3.5 h-3.5" />}
                {copiedType === "html" ? t("copied_bang") : t("note_copy_html")}
              </button>
            )}

            <CopyBlocksMenu
              key={entry.id}
              blocks={copyBlocks}
              t={t}
              buttonClassName="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all"
              buttonStyle={{ background: "var(--bg-input)", color: "var(--text)", border: "1px solid var(--border)" }}
            />

            <div className="h-4 w-px bg-[var(--border)] mx-1 hidden sm:block" />

            <button
              type="button"
              onClick={() => handleExport("md")}
              className="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all"
              style={{ background: "var(--bg-input)", color: "var(--text-muted)", border: "1px solid var(--border)" }}
            >
              <Download className="w-3.5 h-3.5" /> .MD
            </button>
            <button
              type="button"
              onClick={() => handleExport("txt")}
              className="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all"
              style={{ background: "var(--bg-input)", color: "var(--text-muted)", border: "1px solid var(--border)" }}
            >
              <Download className="w-3.5 h-3.5" /> .TXT
            </button>
          </div>

          <div className="flex items-center gap-2">
            {isEditing ? (
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all"
                style={{ background: "var(--emerald)", color: "#000" }}
              >
                <Save className="w-3.5 h-3.5" /> {isSaving ? t("note_saving") : t("note_save_changes")}
              </button>
            ) : (
              onSaveEntry && (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition-all"
                  style={{ background: "var(--bg-input)", color: "var(--cyan)", border: "1px solid var(--border)" }}
                >
                  <Edit3 className="w-3.5 h-3.5" /> {t("note_edit")}
                </button>
              )
            )}
          </div>
        </div>

        {/* Content Body */}
        <div className="relative p-6 flex-1 overflow-y-auto custom-scrollbar leading-relaxed">
          {isEditing ? (
            <div className="flex flex-col h-full gap-2">
              <textarea
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                dir="auto"
                aria-label={t("note_body_label")}
                className="w-full flex-1 min-h-[300px] p-4 rounded-xl text-sm font-mono focus:outline-none transition-all resize-none"
                style={{
                  background: "var(--bg-input)",
                  border: "1px solid var(--accent-bright)",
                  color: "var(--text)",
                }}
              />
              {saveError && (
                <p className="text-xs px-1" style={{ color: "#f87171" }}>{saveError}</p>
              )}
            </div>
          ) : richHtml ? (
            <div
              ref={richContentRef}
              className={`prose prose-invert max-w-none text-sm leading-relaxed ${
                isArBody ? "font-arabic ar-text" : ""
              }`}
              dir={isArBody ? "rtl" : "auto"}
              lang={isArBody ? "ar" : undefined}
              style={{ color: "var(--text)" }}
              dangerouslySetInnerHTML={{ __html: richHtml }}
            />
          ) : (
            <div
              className={`text-sm leading-relaxed whitespace-pre-wrap select-text break-words ${
                isArBody ? "font-arabic ar-text" : ""
              }`}
              dir={isArBody ? "rtl" : "auto"}
              lang={isArBody ? "ar" : undefined}
              style={{ color: "var(--text)" }}
            >
              {plainText}
            </div>
          )}
          {!isEditing && richHtml && (
            <BlockCopyButtons key={entry.id} contentRef={richContentRef} mode="scroll" t={t} />
          )}
        </div>

        {/* Footer Stats Bar */}
        <div
          className="px-6 py-3 border-t flex items-center justify-between text-xs shrink-0"
          style={{ borderColor: "var(--border)", background: "var(--bg-base)", color: "var(--text-muted)" }}
        >
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <Type className="w-3.5 h-3.5" /> {charCount} {t("note_characters")}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> {t("note_created")} {new Date(entry.created_at).toLocaleString()}
            </span>
          </div>

          <div className="text-[11px] font-mono" style={{ color: "var(--accent-bright)" }}>
            ID: {entry.id.slice(0, 8)}
          </div>
        </div>
      </div>
    </div>
  );
};

function CodeIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
    >
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}
