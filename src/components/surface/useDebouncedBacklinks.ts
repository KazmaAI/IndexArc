import { useEffect, useState } from "react";
import { backlinksFor, type NoteRef } from "./wikilinks";

/**
 * Backlinks without the per-keystroke full-vault scan: the (intentionally
 * simple) regex scan runs at most once per `delayMs` quiet period and only
 * when `enabled`. Returns the last computed links while pending.
 */
export function useDebouncedBacklinks(notes: NoteRef[], title: string, enabled = true, delayMs = 300): string[] {
  const [links, setLinks] = useState<string[]>([]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      setLinks((prev) => {
        const next = backlinksFor(notes, title);
        return next.length === prev.length && next.every((v, i) => v === prev[i]) ? prev : next;
      });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [notes, title, enabled, delayMs]);

  return links;
}
