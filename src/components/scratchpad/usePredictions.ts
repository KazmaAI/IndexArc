import { useState, useRef, useCallback, useEffect } from "react";
import { measureCaretPos } from "./domText";
import type { RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { LruCache } from "../../lib/intelligence/ollamaGhost";
import { ghostKeyAction } from "../../lib/intelligence/TextIntelligenceService";

export interface UsePredictionsArgs {
  activeIdRef: RefObject<string>;
  editorRef: RefObject<HTMLDivElement | null>;
  protectedIdsRef: RefObject<Set<string>>;
}

const MAX_PREFIX_CHARS = 1500;

export function getPrefixBeforeCaret(editor: Editor): string {
  const { doc, selection } = editor.state;
  const caret = selection.head;
  return doc.textBetween(0, caret, "\n", "\n").slice(-MAX_PREFIX_CHARS);
}

// Inline AI predictions (ghost completion) and the caret position they render at.
export function usePredictions({ activeIdRef, editorRef, protectedIdsRef }: UsePredictionsArgs) {
  const [enablePredictions, setEnablePredictions] = useState<boolean>(() => {
    return localStorage.getItem("indexarc_enable_ghost") !== "false";
  });
  const [ghostCompletion, setGhostCompletion] = useState<string>("");
  const [caretPos, setCaretPos] = useState<{ top: number; left: number } | null>(null);
  const autocompleteTimerRef = useRef<NodeJS.Timeout | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const cacheRef = useRef(new LruCache<string>(64));
  const enablePredictionsRef = useRef(enablePredictions);
  enablePredictionsRef.current = enablePredictions;

  const cancelPrediction = useCallback(() => {
    requestSeqRef.current++;
    if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
    autocompleteTimerRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    setGhostCompletion("");
    setCaretPos(null);
  }, []);

  const togglePredictions = () => {
    cancelPrediction();
    setEnablePredictions((prev) => {
      const next = !prev;
      localStorage.setItem("indexarc_enable_ghost", String(next));
      return next;
    });
  };

  const updateCaretPos = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const pos = measureCaretPos(editor);
    setCaretPos(pos);
  }, []);

  const triggerAutocomplete = useCallback((prefixText: string) => {
    cancelPrediction();
    if (protectedIdsRef.current.has(activeIdRef.current) || !enablePredictionsRef.current) return;

    const cleanPrefix = String(prefixText || "").slice(-MAX_PREFIX_CHARS);
    if (!cleanPrefix || cleanPrefix.trim().length < 3) return;

    const requestId = requestSeqRef.current;
    const noteId = activeIdRef.current;
    const cacheKey = `${noteId}\n${cleanPrefix}`;

    if (cacheRef.current.get(cacheKey) !== undefined) {
      const cached = cacheRef.current.get(cacheKey)!;
      if (cached) {
        setGhostCompletion(cached);
        updateCaretPos();
      }
      return;
    }

    autocompleteTimerRef.current = setTimeout(async () => {
      if (requestSeqRef.current !== requestId || activeIdRef.current !== noteId || protectedIdsRef.current.has(noteId)) return;
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const res = await fetch("/api/autocomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prefix: cleanPrefix, maxTokens: 16, tab_id: noteId }),
          signal: controller.signal,
        });
        const data = await res.json();
        if (requestSeqRef.current !== requestId || activeIdRef.current !== noteId || protectedIdsRef.current.has(noteId)) return;
        if (!res.ok || data?.done === true) return;

        const comp = typeof data?.completion === "string" ? data.completion : "";
        const trimmed = comp.trim();
        if (!trimmed || trimmed === cleanPrefix.trim() || trimmed === cleanPrefix.trimStart().trimEnd()) return;
        cacheRef.current.set(cacheKey, comp);
        setGhostCompletion(comp);
        updateCaretPos();
      } catch {
        // Aborted, stale, unavailable, or malformed predictions are dismissed.
      } finally {
        if (requestSeqRef.current === requestId) abortRef.current = null;
      }
    }, 220);
  }, [cancelPrediction, protectedIdsRef, activeIdRef, updateCaretPos]);

  useEffect(() => cancelPrediction, [cancelPrediction]);

  return { cancelPrediction, enablePredictions, ghostCompletion, setCaretPos, setGhostCompletion, togglePredictions, triggerAutocomplete };
}

export { ghostKeyAction };
export type { GhostAction } from "../../lib/intelligence/TextIntelligenceService";
