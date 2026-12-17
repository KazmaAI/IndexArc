import { Lock, AlertTriangle } from "lucide-react";
import type { Settings } from "../../types";
import type { TranslationDict } from "../../utils/i18n";

export interface PrivacySectionProps {
  onPatchSettings: (patch: Partial<Settings>) => void;
  settings: Settings;
  t: (key: keyof TranslationDict) => string;
}

const FILE_SWITCHES = [
  ["file_open_md", "files_open_md", "md"],
  ["file_open_txt", "files_open_txt", "txt"],
  ["file_open_json", "files_open_json", "json"],
  ["file_open_yaml", "files_open_yaml", "yaml"],
  ["file_open_data", "files_open_data", "data"],
  ["file_open_pdf", "files_open_pdf", "pdf"],
  ["file_open_doc", "files_open_doc", "doc"],
  ["file_open_sheet", "files_open_sheet", "sheet"],
] as const;

export function PrivacySection({ onPatchSettings, settings, t }: PrivacySectionProps) {
  return (
    <>
      <div className="space-y-2 rounded-xl p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <div className="text-xs font-semibold" style={{ color: "var(--text)" }}>{t("files_open_title")}</div>
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>{t("files_open_desc")}</p>
        {FILE_SWITCHES.map(([key, label, kind]) => (
          <label key={key} className="flex items-center gap-2 cursor-pointer text-xs" style={{ color: "var(--text-dim)" }}>
            <input
              type="checkbox"
              checked={!!settings[key]}
              className="accent-blue-500"
              onChange={(e) => {
                const enabled = e.target.checked;
                onPatchSettings({ [key]: enabled });
                void window.electronAPI?.setFileAssociation?.(kind, enabled);
              }}
            />
            <span>{t(label)}</span>
          </label>
        ))}
        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{t("files_open_confirm")}</p>
      </div>
      {/* Opt-in crash log (R5) */}
      <div className="space-y-2 rounded-xl p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <label className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 cursor-pointer">
          <input
            type="checkbox"
            checked={!!settings.crash_reports_enabled}
            onChange={(e) => onPatchSettings({ crash_reports_enabled: e.target.checked })}
            className="accent-blue-500 mt-0.5 row-span-2 self-start"
          />
          <span className="text-xs" style={{ color: "var(--text)" }}>{t("crash_reports_label")}</span>
          <span className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>{t("crash_reports_desc")}</span>
        </label>
      </div>
      {/* Auto-Lock */}
      <div className="space-y-3 rounded-xl p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <h3 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: "var(--cyan)" }}>
          <Lock className="w-3.5 h-3.5" /> {t("autolock_section_title")}
        </h3>
        <label className="block text-xs space-y-1">
          <span style={{ color: "var(--text-dim)" }}>{t("autolock_minutes_label")}</span>
          <input
            type="number"
            min={0}
            max={1440}
            value={settings.auto_lock_minutes ?? 5}
            onChange={(e) => onPatchSettings({ auto_lock_minutes: Math.max(0, Math.min(1440, Number(e.target.value) || 0)) })}
            className="w-28 rounded-lg px-2 py-1.5 text-sm"
            style={{ background: "var(--bg-input)", border: "1px solid var(--border-input)", color: "var(--text)", fontFamily: "var(--font-mono)" }}
          />
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>{t("autolock_desc")}</p>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={!!settings.lock_on_minimize}
            onChange={(e) => onPatchSettings({ lock_on_minimize: e.target.checked })}
            className="accent-blue-500"
          />
          <span className="text-xs" style={{ color: "var(--text)" }}>{t("autolock_minimize_label")}</span>
        </label>
        <label className="block text-xs space-y-1">
          <span style={{ color: "var(--text-dim)" }}>{t("clipboard_clear_label")}</span>
          <input
            type="number"
            min={0}
            max={600}
            value={settings.clipboard_clear_seconds ?? 45}
            onChange={(e) => onPatchSettings({ clipboard_clear_seconds: Math.max(0, Math.min(600, Number(e.target.value) || 0)) })}
            className="w-28 rounded-lg px-2 py-1.5 text-sm"
            style={{ background: "var(--bg-input)", border: "1px solid var(--border-input)", color: "var(--text)", fontFamily: "var(--font-mono)" }}
          />
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>{t("clipboard_clear_desc")}</p>
        </label>
      </div>

      {/* Egress consent — audit H2: cloud AI and the public LanguageTool API
          stay disabled until the user explicitly opts in. */}
      <div
        className="space-y-3 rounded-xl p-4"
        style={{ background: "var(--amber-bg)", border: "1px solid rgba(251, 191, 36, 0.25)" }}
      >
        <h3 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: "var(--amber)" }}>
          <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("egress_title")}
        </h3>
        <label className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 cursor-pointer select-none">
          <input
            type="checkbox"
            className="sr-only peer"
            checked={settings.ai_cloud_consent === true}
            onChange={(e) => onPatchSettings({ ai_cloud_consent: e.target.checked })}
          />
          <div
            className="w-9 h-5 rounded-full transition-colors peer-focus:outline-none row-span-2 self-start"
            style={{ background: settings.ai_cloud_consent ? "var(--amber)" : "var(--bg-input)", border: "1px solid var(--border)" }}
          >
          </div>
          <span className="text-xs font-medium" style={{ color: "var(--text)" }}>{t("egress_cloud_label")}</span>
          <span className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>{t("egress_cloud_desc")}</span>
        </label>
        <label className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 cursor-pointer select-none">
          <input
            type="checkbox"
            className="sr-only peer"
            checked={settings.languagetool_enabled === true}
            onChange={(e) => onPatchSettings({ languagetool_enabled: e.target.checked })}
          />
          <div
            className="w-9 h-5 rounded-full transition-colors peer-focus:outline-none row-span-2 self-start"
            style={{ background: settings.languagetool_enabled ? "var(--amber)" : "var(--bg-input)", border: "1px solid var(--border)" }}
          >
          </div>
          <span className="text-xs font-medium" style={{ color: "var(--text)" }}>{t("egress_lt_label")}</span>
          <span className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>{t("egress_lt_desc")}</span>
        </label>
      </div>
    </>
  );
}
