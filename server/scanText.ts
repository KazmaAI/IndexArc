// Linear scans for text that comes from outside (imports, stored notes).
// A lazy regex such as /<Entry>([\s\S]*?)<\/Entry>/g rescans the rest of the
// text for every opening marker without a closer, so a crafted file can keep
// the server busy for hours. indexOf stops at the first missing closer.

/** The text between each `open` … `close` pair, in order. */
export function spansBetween(text: string, open: string, close: string): string[] {
  const spans: string[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(open, from);
    if (start < 0) return spans;
    const end = text.indexOf(close, start + open.length);
    if (end < 0) return spans;
    spans.push(text.slice(start + open.length, end));
    from = end + close.length;
  }
}

/** Replace each `open` … `close` pair, markers included. An unclosed marker stays. */
export function replaceSpans(text: string, open: string, close: string, replacement: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const start = text.indexOf(open, from);
    const end = start < 0 ? -1 : text.indexOf(close, start + open.length);
    if (end < 0) return out + text.slice(from);
    out += text.slice(from, start) + replacement;
    from = end + close.length;
  }
}
