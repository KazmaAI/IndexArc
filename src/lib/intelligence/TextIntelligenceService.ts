export type GhostAction = "all" | "word" | "dismiss";

export function ghostKeyAction(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; rtl?: boolean }): GhostAction | null {
  if (event.key === "Escape") return "dismiss";
  if (event.key === "Tab" && !event.shiftKey) return "all";
  const wordKey = event.rtl ? "ArrowLeft" : "ArrowRight";
  if (event.key === wordKey && (event.ctrlKey || event.metaKey) && !event.shiftKey) return "word";
  return null;
}

/**
 * The text to insert when a suggestion is accepted after `before`. A space
 * is added only when neither side already has one, so accepting never makes
 * a double space or glues two words together.
 */
export function ghostInsertText(before: string, text: string): string {
  if (!text) return "";
  if (!before || /\s$/.test(before) || /^\s/.test(text)) return text;
  return ` ${text}`;
}

export function acceptGhost(ghost: string, action: Exclude<GhostAction, "dismiss">): { taken: string; rest: string } {
  if (!ghost) return { taken: "", rest: "" };
  if (action === "all") return { taken: ghost, rest: "" };
  const match = /^\s*\S+/.exec(ghost);
  const taken = match ? match[0] : ghost;
  return { taken, rest: ghost.slice(taken.length) };
}

export class TextIntelligenceService {
  private ghost = "";
  private readonly listeners = new Set<() => void>();

  current(): string {
    return this.ghost;
  }

  offer(text: string): void {
    this.ghost = text;
    this.emit();
  }

  dismiss(): void {
    if (!this.ghost) return;
    this.ghost = "";
    this.emit();
  }

  accept(action: Exclude<GhostAction, "dismiss">): string {
    const { taken, rest } = acceptGhost(this.ghost, action);
    this.ghost = rest;
    this.emit();
    return taken;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
