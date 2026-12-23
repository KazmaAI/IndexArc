// Copyable blocks: the quoted (or fenced) chunks people actually want to copy
// out of a file or note — e.g. three prompts stored as three blockquotes.
// One block per `> …` run, fenced code block, or """…""" span, in document
// order, with the quote markers / fences stripped so the clipboard gets the
// clean prompt text instead of the markdown around it.

export type CopyBlockKind = "quote" | "code";

export interface CopyBlock {
  kind: CopyBlockKind;
  /** Clean text for the clipboard: no `>` markers, no fences. */
  text: string;
  /** First non-empty line, whitespace-collapsed, for menu previews. */
  preview: string;
  lines: number;
  /** Char offsets into the source text, or -1 for blocks parsed from HTML. */
  start: number;
  end: number;
}

interface SrcLine {
  text: string;
  start: number;
  end: number;
}

/** Split keeping offsets, so `start`/`end` index the original source. */
function splitLines(src: string): SrcLine[] {
  const lines: SrcLine[] = [];
  let i = 0;
  while (i < src.length) {
    let j = i;
    while (j < src.length && src[j] !== "\n" && src[j] !== "\r") j++;
    const sep = src[j] === "\r" && src[j + 1] === "\n" ? 2 : src[j] === "\n" || src[j] === "\r" ? 1 : 0;
    lines.push({ text: src.slice(i, j), start: i, end: j });
    i = j + sep;
    if (!sep) break;
  }
  return lines;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const TRIPLE_OPEN = /^ {0,3}(""")/;
const TRIPLE_OPEN_SQ = /^ {0,3}(''')/;

/** Strip one or more quote markers (`>`, `>>`, `> >`) off a line. */
function stripQuoteMarker(line: string): string | null {
  let s = line;
  let stripped = false;
  let m: RegExpMatchArray | null;
  while ((m = s.match(/^ {0,3}>(?:[ \t])?/))) {
    s = s.slice(m[0].length);
    stripped = true;
  }
  return stripped ? s : null;
}

function makePreview(text: string): string {
  for (const line of text.split("\n")) {
    const p = line.replace(/\s+/g, " ").trim();
    if (p) return p.length > 80 ? `${p.slice(0, 80).trimEnd()}…` : p;
  }
  return "";
}

function finish(kind: CopyBlockKind, raw: string[], start: number, end: number): CopyBlock | null {
  let lo = 0;
  let hi = raw.length;
  while (lo < hi && !raw[lo].trim()) lo++;
  while (hi > lo && !raw[hi - 1].trim()) hi--;
  if (lo >= hi) return null;
  const text = raw.slice(lo, hi).join("\n");
  return { kind, text, preview: makePreview(text), lines: hi - lo, start, end };
}

/** Extract quoted/fenced blocks from markdown or plain text, in order. */
export function extractCopyBlocks(input: string): CopyBlock[] {
  const src = String(input ?? "");
  if (!src.trim()) return [];
  const lines = splitLines(src);
  const lastEnd = lines[lines.length - 1]?.end ?? 0;
  const blocks: CopyBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].text;

    // Fenced code block: ```…``` or ~~~…~~~ (closing fence at least as long).
    const fence = line.match(FENCE_OPEN);
    if (fence && !(fence[1][0] === "`" && line.slice(fence[0].length).includes("`"))) {
      const ch = fence[1][0];
      const len = fence[1].length;
      const content: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        const close = lines[j].text.match(FENCE_CLOSE);
        if (close && close[1][0] === ch && close[1].length >= len) {
          closed = true;
          break;
        }
        content.push(lines[j].text);
        j++;
      }
      const block = finish("code", content, lines[i].start, closed ? lines[j].end : lastEnd);
      if (block) blocks.push(block);
      i = closed ? j + 1 : lines.length;
      continue;
    }

    // Blockquote run: consecutive `>` lines (a bare `>` is a paragraph break).
    // A blank line without `>` ends the run, so prompts separated by blank
    // lines stay separate blocks.
    if (stripQuoteMarker(line) !== null) {
      const content: string[] = [];
      let j = i;
      while (j < lines.length) {
        const stripped = stripQuoteMarker(lines[j].text);
        if (stripped === null) break;
        content.push(stripped);
        j++;
      }
      const block = finish("quote", content, lines[i].start, lines[j - 1].end);
      if (block) blocks.push(block);
      i = j;
      continue;
    }

    // Triple-quoted span: """…""" (or '''…''') starting a line.
    const triple = line.match(TRIPLE_OPEN) ?? line.match(TRIPLE_OPEN_SQ);
    if (triple) {
      const delim = triple[1];
      const rest = line.slice(triple[0].length);
      const sameLine = rest.indexOf(delim);
      if (sameLine >= 0) {
        const block = finish("quote", [rest.slice(0, sameLine)], lines[i].start, lines[i].end);
        if (block) blocks.push(block);
        i++;
        continue;
      }
      const content = [rest];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        const at = lines[j].text.indexOf(delim);
        if (at >= 0) {
          content.push(lines[j].text.slice(0, at));
          closed = true;
          break;
        }
        content.push(lines[j].text);
        j++;
      }
      const block = finish("quote", content, lines[i].start, closed ? lines[j].end : lastEnd);
      if (block) blocks.push(block);
      i = closed ? j + 1 : lines.length;
      continue;
    }

    i++;
  }
  return blocks;
}

/** True for a blockquote/pre that is not nested inside another blockquote/pre. */
export function isTopLevelDomBlock(el: Element): boolean {
  return !el.parentElement?.closest("blockquote, pre");
}

/** Clean clipboard text for one rendered blockquote/pre element. */
export function copyTextForDomBlock(el: Element): string {
  const kind: CopyBlockKind = el.tagName.toLowerCase() === "pre" ? "code" : "quote";
  const raw = kind === "code" ? el.textContent || "" : fragmentToText((el as HTMLElement).innerHTML);
  return raw.replace(/^\n+/, "").replace(/(^|[^\n])\n+$/, "$1");
}

/** HTML → text with the same block rules as `htmlToPlainText` in noteHtml. */
function fragmentToText(html: string): string {
  // DOMParser builds an inert document: nothing in the fragment is loaded or
  // run while its text is read.
  const d = new DOMParser().parseFromString(
    html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, "\n</$1>"),
    "text/html",
  ).body;
  return (d.textContent || "").replace(/[\u00A0\u1680\u180E\u2000-\u200B\u202F\u205F\u3000]/g, " ");
}

/**
 * Extract top-level <blockquote> / <pre> blocks from rendered HTML (rich
 * notes, the note viewer, .docx files). A block nested inside another block
 * (e.g. a <pre> inside a <blockquote>) belongs to the outer one. Parsing via
 * DOMParser is inert — the document never executes or loads anything.
 */
export function extractCopyBlocksFromHtml(html: string): CopyBlock[] {
  if (!html || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks: CopyBlock[] = [];
  doc.querySelectorAll("blockquote, pre").forEach((el) => {
    if (!isTopLevelDomBlock(el)) return;
    const kind: CopyBlockKind = el.tagName.toLowerCase() === "pre" ? "code" : "quote";
    const text = copyTextForDomBlock(el);
    if (!text.trim()) return;
    blocks.push({ kind, text, preview: makePreview(text), lines: text.split("\n").length, start: -1, end: -1 });
  });
  return blocks;
}
