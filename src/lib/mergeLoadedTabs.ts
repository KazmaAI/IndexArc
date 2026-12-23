import type { ScratchTab } from "../types";

/** Default names the scratchpad may replace with the first line. */
export function isDefaultNoteTitle(title: string | undefined): boolean {
  return /^Scratch( \d+)?$/.test(title || "");
}

/** A note nobody has typed in or named: default title, no text. */
export function isBlankDefaultNote(tab: ScratchTab): boolean {
  if (tab.title_custom || !isDefaultNoteTitle(tab.title)) return false;
  return !hasVisibleText(tab.content || "");
}

/**
 * True when the HTML holds any character outside tags, apart from white space
 * and `&nbsp;`. This is an emptiness test, not a sanitizer: nothing it reads
 * is rendered. One pass, no regular expression.
 */
function hasVisibleText(html: string): boolean {
  let i = 0;
  while (i < html.length) {
    const ch = html[i];
    if (ch === "<") {
      const close = html.indexOf(">", i + 1);
      if (close === -1) return true; // an unclosed "<" is text
      i = close + 1;
    } else if (html.startsWith("&nbsp;", i)) {
      i += 6;
    } else if (ch.trim() === "") {
      i += 1;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * The editor needs one tab to show before the server answers, so each mount
 * starts on a fresh blank placeholder. Once the server has real notes, that
 * placeholder must not be merged in as a "tab created during the load" — it
 * was saved as a new empty note on every visit. A placeholder the user typed
 * in or renamed is real work and is kept.
 */
export function dropUntouchedPlaceholders(local: ScratchTab[], placeholderIds: Iterable<string>): ScratchTab[] {
  const ids = new Set(placeholderIds);
  return local.filter((t) => !(ids.has(t.id) && isBlankDefaultNote(t)));
}

/**
 * Server load must not throw away a name or a paragraph that exists only in
 * this window. Held tabs are unsaved edits (a conflict, a locked-out save,
 * or a save still waiting). During the FIRST load the save queue is not
 * primed yet, so typing made before it lands is only in `local` — differing
 * local content wins there too (the server rev is kept, so the save queue
 * detects the divergence instead of believing the text is already saved).
 * Local-only tabs (created during the load) are appended. A local title
 * wins when the user named the note, or when the server still has the
 * default name. Note: on later reloads `local` is the last synced state,
 * so identical content is a no-op and differing content is real local edits.
 */
export function mergeLoadedTabs(server: ScratchTab[], local: ScratchTab[], held: ScratchTab[]): ScratchTab[] {
  const localBy = new Map(local.map((t) => [t.id, t]));
  const heldBy = new Map(held.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const merged = server.map((s) => {
    seen.add(s.id);
    const l = localBy.get(s.id);
    const h = heldBy.get(s.id);
    let next: ScratchTab = { ...s };
    if (l && l.title && l.title !== s.title && (l.title_custom || ( !isDefaultNoteTitle(l.title) && isDefaultNoteTitle(s.title)))) {
      next = { ...next, title: l.title, title_custom: l.title_custom || next.title_custom };
    }
    if (l && l.content && l.content !== s.content) next = { ...next, content: l.content };
    if (h && h.content !== s.content) next = { ...next, content: h.content };
    if (h && h.title && h.title !== next.title && (h.title_custom || isDefaultNoteTitle(s.title))) {
      next = { ...next, title: h.title, title_custom: h.title_custom || next.title_custom };
    }
    return next;
  });
  for (const t of [...local, ...held]) {
    if (!seen.has(t.id)) {
      seen.add(t.id);
      merged.push(t);
    }
  }
  return merged;
}
