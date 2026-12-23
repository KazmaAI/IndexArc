// Note actions live on the right of the writing bar: the scratchpad keeps
// itself (Saved), filing a copy is Save as note, Copy is the words, and
// everything else is the ··· menu.
import React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { AlignJustify, ArrowLeftRight, Check, Copy, FileDown, History, KeyRound, LifeBuoy, Loader2, MoreHorizontal, Save, Sparkles, Trash2, Undo2, Wand2, Zap, ZapOff } from "lucide-react";
import type { Busy, RewriteStyle } from "../../types";
import type { TranslationDict } from "../../utils/i18n";
import { fill } from "../home/DashboardCards";
import { useInlineCheck } from "../feedback/useInlineCheck";
import { REWRITE_STYLES, REWRITE_STYLE_KEYS } from "./constants";

const quiet = "quiet-btn inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";
const item = "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-start text-xs outline-none data-[highlighted]:bg-[var(--bg-hover)] data-[disabled]:opacity-40";
const heading = "px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wide";

export interface NoteToolbarProps {
  appPicker: React.ReactNode;
  noteApp?: string;
  b: Busy;
  copied: boolean;
  hasSecret: boolean;
  hasText: boolean;
  isProtected: boolean;
  proofreaderOn: boolean;
  enablePredictions: boolean;
  canCompare: boolean;
  canUndoRephrase: boolean;
  style: RewriteStyle;
  setStyle: (s: RewriteStyle) => void;
  onSaveToApp: () => void;
  onSaveSecret: () => void;
  onSaveNote: () => void;
  onCopy: () => void;
  onExportMarkdown: () => void;
  /** "Copy block" menu for quoted/fenced blocks in this note. */
  copyBlocksSlot?: React.ReactNode;
  onDetect: () => void;
  onProofread: () => void;
  onRephrase: () => void;
  onUndoRephrase: () => void;
  onFormat: () => void;
  onTogglePredictions: () => void;
  onHistory: () => void;
  onCompare: () => void;
  onRescue: () => void;
  onClear: () => void;
  t: (key: keyof TranslationDict) => string;
}

function MenuItem({
  disabled,
  onSelect,
  children,
  danger,
  title,
}: {
  disabled?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
  danger?: boolean;
  title?: string;
}) {
  return (
    <DropdownMenu.Item
      className={item}
      style={{ color: danger ? "var(--danger)" : "var(--text-dim)" }}
      disabled={disabled}
      title={title}
      onSelect={onSelect}
    >
      {children}
    </DropdownMenu.Item>
  );
}

export function NoteToolbar(p: NoteToolbarProps) {
  const { t, b } = p;
  const copyMark = useInlineCheck("scratchpad-copy");
  const copied = copyMark.copied || p.copied;
  const saveLabel = p.noteApp
    ? fill(t("notes_save_to_app"), { app: p.noteApp })
    : p.hasSecret
      ? t("scratchpad_save_secret")
      : t("scratchpad_save_note");
  const onSave = p.noteApp ? p.onSaveToApp : p.hasSecret ? p.onSaveSecret : p.onSaveNote;

  return (
    <div className="editor-note-actions">
      {p.appPicker}
      <span className="text-xs" style={{ color: "var(--emerald)" }}>{b.save ? t("scratchpad_saving") : t("scratchpad_kept")}</span>
      <button type="button" className={quiet} onClick={onSave} disabled={b.save} title={saveLabel} aria-label={saveLabel}>
        {b.save ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : p.noteApp || p.hasSecret ? <KeyRound className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
        <span className="max-w-[10rem] truncate">{saveLabel}</span>
      </button>
      {p.copyBlocksSlot}
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" className={quiet} onClick={() => { p.onCopy(); copyMark.mark(); }} disabled={!p.hasText} title={t("notes_copy_all_title")} aria-label={t("notes_copy_all_title")}>
            {copied ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
            {copied ? t("scratchpad_copied") : t("notes_copy_all")}
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="lab-tip" sideOffset={6}>{t("notes_copy_all_title")}</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className={quiet} aria-label={t("notes_more")}>
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="lab-menu w-56" sideOffset={4} align="end">
            <div className={heading} style={{ color: "var(--text-muted)" }}>{t("scratchpad_detect")}</div>
            <MenuItem disabled={b.analyze || !p.hasText} onSelect={p.onDetect}>
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("scratchpad_detect")}
            </MenuItem>
            {p.proofreaderOn && !p.isProtected && (
              <MenuItem disabled={b.proofread || !p.hasText} onSelect={p.onProofread}>
                <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} /> {b.proofread ? t("scratchpad_proofreading") : t("scratchpad_proofread")}
              </MenuItem>
            )}
            <DropdownMenu.Separator className="my-1 h-px" style={{ background: "var(--border)" }} />
            <div className={heading} style={{ color: "var(--text-muted)" }}>{t("scratchpad_rephrase")}</div>
            <MenuItem disabled={b.rewrite || !p.hasText} onSelect={p.onRephrase}>
              <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="flex-1">{b.rewrite ? t("scratchpad_rewriting") : t("scratchpad_rephrase")}</span>
              <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{t(REWRITE_STYLE_KEYS[p.style] as keyof TranslationDict) || p.style}</span>
            </MenuItem>
            <div className="flex flex-wrap gap-1 px-2.5 pb-1.5" role="radiogroup" aria-label={t("notes_rephrase_style")}>
              {REWRITE_STYLES.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={p.style === s} onClick={() => p.setStyle(s)} className="px-2 py-0.5 rounded-full text-[10px]" style={{ background: p.style === s ? "var(--accent-bg)" : "var(--bg-input)", color: p.style === s ? "var(--accent-bright)" : "var(--text-muted)", border: `1px solid ${p.style === s ? "var(--border-hover)" : "var(--border)"}` }}>
                  {t(REWRITE_STYLE_KEYS[s] as keyof TranslationDict) || s}
                </button>
              ))}
            </div>
            {p.canUndoRephrase && (
              <MenuItem disabled={b.rewrite} onSelect={p.onUndoRephrase}>
                <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("scratchpad_rephrase_undo")}
              </MenuItem>
            )}
            {!p.isProtected && (
              <MenuItem disabled={!p.hasText} onSelect={p.onFormat} title={t("format_paragraphs_title")}>
                <AlignJustify className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("format_paragraphs")}
              </MenuItem>
            )}
            <DropdownMenu.Item
              className={item}
              style={{ color: "var(--text-dim)" }}
              onSelect={(e) => { e.preventDefault(); p.onTogglePredictions(); }}
            >
              {p.enablePredictions ? <Zap className="w-3.5 h-3.5" strokeWidth={1.75} /> : <ZapOff className="w-3.5 h-3.5" strokeWidth={1.75} />}
              <span className="flex-1">{t("predictions_label")}</span>
              <strong style={{ color: p.enablePredictions ? "var(--accent-bright)" : "var(--text-muted)" }}>{p.enablePredictions ? t("state_on") : t("state_off")}</strong>
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px" style={{ background: "var(--border)" }} />
            {p.noteApp && (
              <MenuItem disabled={b.save} onSelect={p.hasSecret ? p.onSaveSecret : p.onSaveNote}>
                <Save className="w-3.5 h-3.5" strokeWidth={1.75} /> {p.hasSecret ? t("scratchpad_save_secret") : t("scratchpad_save_note")}
              </MenuItem>
            )}
            <MenuItem disabled={!p.hasText} onSelect={p.onExportMarkdown}>
              <FileDown className="w-3.5 h-3.5" strokeWidth={1.75} /> Export as `.md`
            </MenuItem>
            <MenuItem onSelect={p.onHistory} title={t("scratchpad_history_title")}>
              <History className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("scratchpad_history")}
            </MenuItem>
            <MenuItem disabled={!p.canCompare} onSelect={p.onCompare} title={t("scratchpad_compare_title")}>
              <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("scratchpad_compare")}
            </MenuItem>
            <MenuItem onSelect={p.onRescue} title={t("scratchpad_rescue_title")}>
              <LifeBuoy className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("scratchpad_rescue")}
            </MenuItem>
            {!p.isProtected && (
              <>
                <DropdownMenu.Separator className="my-1 h-px" style={{ background: "var(--border)" }} />
                <MenuItem disabled={!p.hasText} onSelect={p.onClear} danger>
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("scratchpad_clear")}
                </MenuItem>
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
