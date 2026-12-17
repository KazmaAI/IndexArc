// Messages that may cross from a document parser into the app.
// The parser has no Electron bridge. HTML is reduced to text before it is shown.

export const PARSER_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob: data:";

export interface ParserTextMessage {
  type: "text";
  text: string;
  source: "pdf" | "docx" | "xlsx";
}

const SOURCES = new Set(["pdf", "docx", "xlsx"]);

export function sanitizeParserMessage(data: unknown): ParserTextMessage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "text") return null;
  if (typeof record.source !== "string" || !SOURCES.has(record.source)) return null;
  if (typeof record.text !== "string") return null;
  if ("api" in record || "html" in record || "script" in record) return null;
  const text = record.text
    .replace(/<[^<>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .slice(0, 2_000_000);
  return { type: "text", text, source: record.source as ParserTextMessage["source"] };
}

export function pdfLoadOptions(data: Uint8Array): { data: Uint8Array; isEvalSupported: false } {
  return { data, isEvalSupported: false };
}
