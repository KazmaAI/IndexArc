import type { ReactNode } from "react";

export interface TextCounts {
  lines: number;
  words: number;
  chars: number;
}

export function countText(text: string): TextCounts {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.length === 0 ? 0 : normalized.split("\n").length;
  const words = normalized.trim() ? normalized.trim().split(/\s+/).length : 0;
  return { lines, words, chars: [...normalized].length };
}

export interface SurfaceLabels {
  viewing: string;
  enable: string;
  lines: string;
  words: string;
  chars: string;
  rich: string;
  source: string;
}

export function VaultDocumentSurface({
  name,
  path,
  formatLabel,
  text,
  lens,
  labels: labelOverrides,
  onLens,
  canEdit,
  editing,
  onEnableEditing,
  children,
}: {
  name: string;
  path?: string;
  formatLabel: string;
  text: string;
  lens: "rich" | "source";
  onLens?: (lens: "rich" | "source") => void;
  canEdit: boolean;
  editing: boolean;
  onEnableEditing?: () => void;
  /** Translated chrome text; anything left out falls back to English. */
  labels?: Partial<SurfaceLabels>;
  children?: ReactNode;
}) {
  const counts = countText(text);
  const labels: SurfaceLabels = {
    viewing: "Viewing",
    enable: "Enable disk editing",
    lines: "lines",
    words: "words",
    chars: "chars",
    rich: "Rich",
    source: "Source",
    ...labelOverrides,
  };
  return (
    <section className="vault-document-surface">
      <div className="flex items-center gap-2 text-xs min-w-0">
        <div className="min-w-0">
          <div className="font-medium truncate">{name}</div>
          {path && <div className="truncate" style={{ color: "var(--text-muted)" }}>{path}</div>}
        </div>
        <span className="px-1.5 py-0.5 rounded" style={{ background: "var(--accent-bg)", color: "var(--accent-bright)" }}>{formatLabel}</span>
        <span style={{ color: "var(--text-muted)" }}>{counts.lines} {labels.lines}</span>
        <span style={{ color: "var(--text-muted)" }}>{counts.words} {labels.words}</span>
        <span style={{ color: "var(--text-muted)" }}>{counts.chars} {labels.chars}</span>
        {onLens && (
          <button type="button" className="px-2 py-0.5 rounded-full" style={{ border: "1px solid var(--border)" }} onClick={() => onLens(lens === "rich" ? "source" : "rich")}>
            {lens === "rich" ? labels.source : labels.rich}
          </button>
        )}
        {canEdit && !editing && (
          <button type="button" className="px-2 py-0.5 rounded-full" style={{ border: "1px solid var(--border-glow)", color: "var(--accent-bright)" }} onClick={onEnableEditing}>
            {labels.viewing} · {labels.enable}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}
