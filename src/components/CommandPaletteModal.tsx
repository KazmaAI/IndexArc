import React, { useState, useEffect, useMemo } from "react";
import { Search, X, StickyNote, KeyRound, Terminal, Compass, ArrowRight, AppWindow } from "lucide-react";
import { VaultEntry, Tab, Settings } from "../types";
import { getTranslation } from "../utils/i18n";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { isArabicText, maskValue } from "../utils";
import { rankOmnibar } from "./omnibar/rank";
import { htmlToPlainText } from "../lib/noteHtml";
import type { ScratchTab } from "../types";

export type PaletteCommand = "today" | "new" | "copy-secret" | "scan-env" | "ask";

interface CommandPaletteModalProps {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  entries: VaultEntry[];
  onSelectEntry: (entry: VaultEntry) => void;
  onNavigateTab: (tab: Tab) => void;
  scratchpadTabs: ScratchTab[];
  onOpenScratchpad: (id: string) => void;
  onCommand: (command: PaletteCommand, query: string) => void;
  settings: Settings | null;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onOpen,
  onClose,
  entries,
  onSelectEntry,
  onNavigateTab,
  scratchpadTabs,
  onOpenScratchpad,
  onCommand,
  settings,
}) => {
  const t = (key: Parameters<typeof getTranslation>[1]) => getTranslation(settings, key);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  // Focus trap, Escape-to-close and focus restore (useDialogA11y).
  const dialogRef = useDialogA11y(isOpen, onClose);

  // Keyboard listener for Ctrl+K / Cmd+K (Escape is handled by useDialogA11y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (isOpen) onClose();
        else onOpen(); // toggle — previously this only cleared the query, so the advertised Ctrl+K could never OPEN the palette
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, onOpen]);

  const navActions = useMemo(
    () => [
      { id: "scratchpad", label: t("tab_scratchpad"), icon: <StickyNote className="w-4 h-4 text-emerald-400" /> },
      { id: "library", label: t("tab_library"), icon: <Compass className="w-4 h-4 text-indigo-400" /> },
      { id: "apps", label: t("tab_apps"), icon: <AppWindow className="w-4 h-4 text-violet-400" /> },
      { id: "ask", label: t("tab_ask"), icon: <Search className="w-4 h-4 text-cyan-400" /> },
      { id: "settings", label: t("tab_settings"), icon: <Terminal className="w-4 h-4 text-amber-400" /> },
    ],
    [t]
  );

  const commandActions = [
    { id: "palette-today", label: t("palette_cmd_today"), command: "today" as PaletteCommand, icon: <StickyNote className="w-4 h-4" /> },
    { id: "palette-new", label: t("palette_cmd_new"), command: "new" as PaletteCommand, icon: <StickyNote className="w-4 h-4" /> },
    { id: "palette-copy-secret", label: t("palette_cmd_copy_secret"), command: "copy-secret" as PaletteCommand, icon: <KeyRound className="w-4 h-4" /> },
    { id: "palette-scan-env", label: t("palette_cmd_scan_env"), command: "scan-env" as PaletteCommand, icon: <Terminal className="w-4 h-4" /> },
    { id: "palette-ask", label: t("palette_cmd_ask"), command: "ask" as PaletteCommand, icon: <Search className="w-4 h-4" /> },
  ];

  const filteredEntries = useMemo(() => {
    const ranked = rankOmnibar(entries.map((entry) => ({
      id: entry.id,
      title: entry.name,
      kind: "entry" as const,
      haystack: `${entry.type} ${entry.value} ${(entry.labels || []).join(" ")} ${entry.app || ""} ${entry.env || ""}`,
    })), query);
    const ids = new Set(ranked.map((item) => item.id));
    return entries.filter((entry) => ids.has(entry.id)).sort((a, b) => {
      const order = ranked.map((item) => item.id);
      return order.indexOf(a.id) - order.indexOf(b.id);
    });
  }, [entries, query]);

  const filteredScratchpad = useMemo(() => {
    const items = scratchpadTabs.filter((tab) => !tab.archived).map((tab) => ({
      id: tab.id,
      title: tab.title || "Scratch",
      kind: "note" as const,
      haystack: tab.protected ? "" : htmlToPlainText(tab.content || "").slice(0, 500),
      snippet: tab.protected ? "" : htmlToPlainText(tab.content || "").replace(/\s+/g, " ").trim().slice(0, 160),
    }));
    const ranked = rankOmnibar(items, query);
    const ids = new Set(ranked.map((item) => item.id));
    return ranked.map((rankedItem) => items.find((item) => item.id === rankedItem.id)!).filter((item) => ids.has(item.id));
  }, [scratchpadTabs, query]);

  const showNav = !query.trim();
  const visibleNavActions = showNav ? navActions : [];
  const paletteActions = [...visibleNavActions, ...commandActions];
  const paletteActionCount = paletteActions.length;
  const scratchpadCount = filteredScratchpad.length;

  // Flat selectable order: navigation + commands, scratchpad, then vault entries.
  const total = paletteActionCount + scratchpadCount + filteredEntries.length;
  const clamp = (i: number) => Math.max(0, Math.min(i, total - 1));
  const activate = (flatIndex: number) => {
    if (flatIndex < 0 || flatIndex >= total) return;
    if (flatIndex < paletteActionCount) {
      const action = paletteActions[flatIndex];
      const command = (action as { command?: PaletteCommand }).command;
      if (command) onCommand(command, query);
      else onNavigateTab(action.id as Tab);
      onClose();
    } else if (flatIndex < paletteActionCount + scratchpadCount) {
      onOpenScratchpad(filteredScratchpad[flatIndex - paletteActionCount].id);
      onClose();
    } else {
      onSelectEntry(filteredEntries[flatIndex - paletteActionCount - scratchpadCount]);
      onClose();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => clamp(i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => clamp(i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      activate(selectedIndex);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4 bg-black/75 backdrop-blur-md animate-fade-in">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("palette_dialog_label")}
        className="w-full max-w-2xl rounded-2xl flex flex-col min-w-0 shadow-2xl overflow-hidden transition-all"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border-glow)",
        }}
      >
        {/* Search Input Bar */}
        <div
          className="p-4 border-b flex items-center gap-3 shrink-0"
          style={{ borderColor: "var(--border)", background: "var(--bg-base)" }}
        >
          <Search className="w-5 h-5 shrink-0" style={{ color: "var(--accent-bright)" }} />
          <input
            data-autofocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t("palette_search_placeholder")}
            aria-label={t("palette_dialog_label")}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="palette-results"
            aria-activedescendant={`palette-opt-${selectedIndex}`}
            dir="auto"
            className="w-full bg-transparent text-base focus:outline-none"
            style={{ color: "var(--text)" }}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close_btn")}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-xs font-mono"
            style={{ color: "var(--text-muted)", border: "1px solid var(--border)" }}
          >
            ESC
          </button>
        </div>

        {/* Results Body */}
        <div id="palette-results" role="listbox" aria-label={t("palette_dialog_label")} className="p-2 max-h-[60vh] overflow-y-auto custom-scrollbar space-y-3">
          {/* Quick Navigation Commands */}
          {showNav && (
            <div>
              <div className="px-3 py-1.5 text-[10px] uppercase font-semibold tracking-wider" style={{ color: "var(--text-muted)" }}>
                {t("palette_quick_nav")}
              </div>
              <div className="space-y-1">
                {visibleNavActions.map((action, i) => (
                  <button
                    key={action.id}
                    type="button"
                    id={`palette-opt-${i}`}
                    role="option"
                    aria-selected={selectedIndex === i}
                    onClick={() => activate(i)}
                    className="w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-xs transition-all hover:bg-[var(--bg-hover)]"
                    style={{
                      color: "var(--text)",
                      background: selectedIndex === i ? "var(--bg-hover)" : "transparent",
                    }}
                  >
                    <div className="flex items-center gap-2.5">
                      {action.icon}
                      <span className="font-medium">{action.label}</span>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 opacity-50" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Milestone commands + scratchpad + vault */}
          <div>
            <div className="px-3 py-1.5 text-[10px] uppercase font-semibold tracking-wider" style={{ color: "var(--text-muted)" }}>Commands</div>
            <div className="space-y-1">
              {commandActions.map((action, i) => {
                const flatIndex = visibleNavActions.length + i;
                return (
                  <button key={action.id} type="button" id={`palette-opt-${flatIndex}`} role="option" aria-selected={selectedIndex === flatIndex} onClick={() => activate(flatIndex)} className="w-full text-left px-3 py-2 rounded-xl flex items-center gap-2.5 text-xs hover:bg-[var(--bg-hover)]" style={{ color: "var(--text)", background: selectedIndex === flatIndex ? "var(--bg-hover)" : "transparent" }}>
                    {action.icon}<span>{action.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-3 py-1.5 text-[10px] uppercase font-semibold tracking-wider" style={{ color: "var(--text-muted)" }}>Scratchpad ({filteredScratchpad.length})</div>
            {filteredScratchpad.length === 0 ? <p className="px-3 py-3 text-xs italic" style={{ color: "var(--text-muted)" }}>No matching notes</p> : (
              <div className="space-y-1">
                {filteredScratchpad.map((note, i) => {
                  const flatIndex = paletteActionCount + i;
                  return (
                    <button key={note.id} type="button" id={`palette-opt-${flatIndex}`} role="option" aria-selected={selectedIndex === flatIndex} onClick={() => activate(flatIndex)} className="w-full text-left px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-hover)]" style={{ color: "var(--text)", background: selectedIndex === flatIndex ? "var(--bg-hover)" : "transparent" }}>
                      <div className="flex items-center gap-2" dir="auto"><StickyNote className="w-4 h-4 shrink-0" /><span className="font-medium truncate">{note.title}</span></div>
                      {note.snippet && <div className="truncate max-w-md mt-1" dir="auto" style={{ color: "var(--text-muted)" }}>{note.snippet}</div>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Vault Entries */}
          <div>
            <div className="px-3 py-1.5 text-[10px] uppercase font-semibold tracking-wider" style={{ color: "var(--text-muted)" }}>
              {t("palette_vault_results")} ({filteredEntries.length})
            </div>
            {filteredEntries.length === 0 ? (
              <p className="px-3 py-4 text-xs italic" style={{ color: "var(--text-muted)" }}>
                {t("palette_no_matches")}
              </p>
            ) : (
              <div className="space-y-1">
                {filteredEntries.map((entry, i) => {
                  const flatIndex = paletteActionCount + scratchpadCount + i;
                  const isNote = entry.family === "note";
                  const isSecret = entry.family === "secret";
                  const isCmd = entry.family === "command";
                  const isAr = isArabicText(entry.name);
                  // Secrets (and unidentified high-entropy values) render
                  // MASKED — the same policy as every other list surface.
                  // Search still matches on the real value above.
                  const isMasked = isSecret || entry.family === "unknown";

                  return (
                    <button
                      key={entry.id}
                      type="button"
                      id={`palette-opt-${flatIndex}`}
                      role="option"
                      aria-selected={selectedIndex === flatIndex}
                      onClick={() => activate(flatIndex)}
                      className="w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-all hover:bg-[var(--bg-hover)] group"
                      style={{
                        background: selectedIndex === flatIndex ? "var(--bg-hover)" : "var(--bg-surface)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="shrink-0 p-1.5 rounded-lg" style={{ background: "var(--bg-input)" }}>
                          {isNote && <StickyNote className="w-4 h-4 text-indigo-400" />}
                          {isSecret && <KeyRound className="w-4 h-4 text-amber-400" />}
                          {isCmd && <Terminal className="w-4 h-4 text-cyan-400" />}
                          {!isNote && !isSecret && !isCmd && <Compass className="w-4 h-4 text-rose-400" />}
                        </div>

                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold truncate ${isAr ? "font-arabic ar-text" : ""}`}
                            dir={isAr ? "rtl" : "auto"}
                            style={{ color: "var(--text)" }}
                          >
                            {entry.name}
                          </div>
                          <div className="text-[10px] truncate max-w-md" style={{ color: "var(--text-muted)" }}>
                            {isMasked ? maskValue(entry.value) : entry.value.slice(0, 90)}
                          </div>
                        </div>
                      </div>

                      <span
                        className="text-[10px] px-2 py-0.5 rounded font-mono uppercase shrink-0"
                        style={{ background: "var(--bg-input)", color: "var(--text-muted)" }}
                      >
                        {entry.type}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2 border-t flex items-center justify-between text-[11px]"
          style={{ borderColor: "var(--border)", background: "var(--bg-base)", color: "var(--text-muted)" }}
        >
          <span>{t("palette_hint_use")} <strong>Ctrl + K</strong> {t("palette_hint_toggle")} · <strong>↑↓</strong> {t("palette_hint_navigate")} · <strong>Enter</strong> {t("palette_hint_select")}</span>
          <span>{t("palette_footer_brand")}</span>
        </div>
      </div>
    </div>
  );
};
