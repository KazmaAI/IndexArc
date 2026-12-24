import { replaceSpans } from "./scanText.js";

const BLOCK_TAGS = "address|article|aside|blockquote|div|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul";

function decodeEntity(entity: string, decimal: string | undefined, hex: string | undefined, named: string | undefined): string {
  if (decimal !== undefined || hex !== undefined) {
    const codePoint = Number.parseInt(decimal ?? hex ?? "", decimal !== undefined ? 10 : 16);
    if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
      try { return String.fromCodePoint(codePoint); } catch { return entity; }
    }
    return entity;
  }
  switch ((named ?? "").toLowerCase()) {
    case "amp": return "&";
    case "lt": return "<";
    case "gt": return ">";
    case "quot": return '"';
    case "apos": return "'";
    case "nbsp": return " ";
    default: return entity;
  }
}

const HIDDEN_OPEN = /<(script|style|template|noscript|svg|math|iframe)\b/gi;
const HIDDEN_CLOSE: Record<string, RegExp> = {
  script: /<\/script\s*>/gi,
  style: /<\/style\s*>/gi,
  template: /<\/template\s*>/gi,
  noscript: /<\/noscript\s*>/gi,
  svg: /<\/svg\s*>/gi,
  math: /<\/math\s*>/gi,
  iframe: /<\/iframe\s*>/gi,
};

/** Drop elements whose content is not text. One pass: a tag name without a closer is looked up once. */
function dropHiddenElements(text: string): string {
  const unclosed = new Set<string>();
  let out = "";
  let from = 0;
  HIDDEN_OPEN.lastIndex = 0;
  for (let m = HIDDEN_OPEN.exec(text); m; m = HIDDEN_OPEN.exec(text)) {
    const name = m[1].toLowerCase();
    if (unclosed.has(name)) continue;
    const openEnd = text.indexOf(">", HIDDEN_OPEN.lastIndex);
    if (openEnd < 0) break;
    const closer = HIDDEN_CLOSE[name];
    closer.lastIndex = openEnd + 1;
    if (!closer.test(text)) {
      unclosed.add(name);
      continue;
    }
    out += `${text.slice(from, m.index)} `;
    from = closer.lastIndex;
    HIDDEN_OPEN.lastIndex = from;
  }
  return out + text.slice(from);
}

/** Server-safe HTML-to-text conversion; no DOM, renderer helpers, or external parser. */
export function htmlToPlainText(html: string): string {
  let text = String(html ?? "");
  if (!text) return "";

  text = replaceSpans(text, "<!--", "-->", " ");
  text = dropHiddenElements(text);
  // No tag can end after the last ">". Leaving that tail out keeps the
  // patterns below from scanning to the end of the text for each "<p".
  const lastTagEnd = text.lastIndexOf(">") + 1;
  const tail = text.slice(lastTagEnd);
  text = text.slice(0, lastTagEnd);
  text = text.replace(/<(br|hr)\b[^<>]*>/gi, "\n");
  text = text.replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n");
  text = text.replace(/<\/?(td|th)\b[^>]*>/gi, " ");
  text = text.replace(/<[^<>]+>/g, "");
  text += tail;
  text = text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi, (entity, decimal, hex, named) =>
    decodeEntity(entity, decimal, hex, named),
  );

  return text
    .replace(/[\u00a0\u1680\u180e\u2000-\u200b\u202f\u205f\u3000]/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/(^|[^ \t])[ \t]+\n/g, "$1\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
