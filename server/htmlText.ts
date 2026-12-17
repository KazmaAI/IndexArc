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

/** Server-safe HTML-to-text conversion; no DOM, renderer helpers, or external parser. */
export function htmlToPlainText(html: string): string {
  let text = String(html ?? "");
  if (!text) return "";

  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<(script|style|template|noscript|svg|math|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  text = text.replace(/<(br|hr)\b[^<>]*>/gi, "\n");
  text = text.replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n");
  text = text.replace(/<\/?(td|th)\b[^>]*>/gi, " ");
  text = text.replace(/<[^<>]+>/g, "");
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
