// Canonical CommonMark + GFM for vault notes. HTML notes convert once.
// Underline and text color keep their words and are reported as loss.
// A second pass on the markdown result is a no-op.

export interface FormatLoss {
  underline: number;
  textColor: number;
}

export interface NoteRecord {
  id: string;
  title: string;
  content: string;
}

export interface MigrationSnapshot {
  filename: string;
  body: string;
}

const EMPTY_LOSS = (): FormatLoss => ({ underline: 0, textColor: 0 });

/** Stored scratchpad HTML starts with a tag. Markdown, including fenced code, does not. */
export function looksLikeStoredHtml(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed.startsWith("<")) return false;
  return /<(p|div|h[1-6]|ul|ol|li|blockquote|pre|table|br|strong|em|mark|u|s|del)\b/i.test(trimmed);
}

function escapeInline(text: string): string {
  return text.replace(/[\\*`_[\]]/g, (ch) => `\\${ch}`);
}

/** A fence longer than any backtick run in the code; Markdown has no escape inside code. */
function codeFence(code: string, min: number): string {
  const longest = (code.match(/`+/g) || []).reduce((max, run) => Math.max(max, run.length), 0);
  return "`".repeat(Math.max(min, longest + 1));
}

function renderCode(code: string): string {
  const fence = codeFence(code, 1);
  const pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
  return `${fence}${pad}${code}${pad}${fence}`;
}

function isEmptyBlock(el: Element): boolean {
  const text = (el.textContent || "").replace(/\u00a0/g, " ").trim();
  if (text) return false;
  return !el.querySelector("img, br, code, pre, table, ul, ol");
}

function renderInline(node: Node, loss: FormatLoss): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeInline(node.textContent || "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const inner = () => [...el.childNodes].map((child) => renderInline(child, loss)).join("");
  if (tag === "br") return "  \n";
  if (tag === "strong" || tag === "b") return `**${inner()}**`;
  if (tag === "em" || tag === "i") return `*${inner()}*`;
  if (tag === "s" || tag === "del" || tag === "strike") return `~~${inner()}~~`;
  if (tag === "mark") return `==${inner()}==`;
  if (tag === "code") return renderCode(el.textContent || "");
  if (tag === "u") {
    loss.underline += 1;
    return inner();
  }
  if (tag === "span" && /(?:^|;)\s*color\s*:/i.test(el.getAttribute("style") || "")) {
    loss.textColor += 1;
    return inner();
  }
  if (tag === "a") {
    const href = el.getAttribute("href") || "";
    const text = inner();
    if (!href || /^javascript:/i.test(href)) return text;
    return `[${text}](${href})`;
  }
  return inner();
}

function taskMarker(li: Element): string | null {
  const checked = li.getAttribute("data-checked");
  const box = li.querySelector("input[type=checkbox]");
  if (checked === "true" || box?.hasAttribute("checked")) return "- [x] ";
  if (checked === "false" || box) return "- [ ] ";
  if (li.parentElement?.getAttribute("data-type") === "taskList") return "- [ ] ";
  return null;
}

function renderList(el: Element, ordered: boolean, loss: FormatLoss, indent: string): string {
  const items = [...el.children].filter((child) => child.tagName.toLowerCase() === "li");
  return items.map((li, index) => {
    const marker = taskMarker(li) || (ordered ? `${index + 1}. ` : "- ");
    const inline: string[] = [];
    const nested: string[] = [];
    for (const child of [...li.childNodes]) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = (child as Element).tagName.toLowerCase();
        if (tag === "ul" || tag === "ol") {
          nested.push(renderList(child as Element, tag === "ol", loss, `${indent}  `));
          continue;
        }
        if (tag === "input") continue;
        if (tag === "p" || tag === "div") {
          inline.push(renderInline(child, loss));
          continue;
        }
      }
      inline.push(renderInline(child, loss));
    }
    const head = `${indent}${marker}${inline.join("").trim()}`;
    return nested.length ? `${head}\n${nested.join("\n")}` : head;
  }).join("\n");
}

function renderTable(el: Element, loss: FormatLoss): string {
  const rows = [...el.querySelectorAll("tr")];
  if (!rows.length) return "";
  const cellsOf = (row: Element) => [...row.children].map((cell) =>
    renderInline(cell, loss).replace(/\|/g, "\\|").replace(/\n+/g, " ").trim()
  );
  const header = cellsOf(rows[0]);
  const body = rows.slice(1).map((row) => cellsOf(row));
  const width = Math.max(header.length, ...body.map((row) => row.length), 1);
  const pad = (row: string[]) => {
    const next = row.slice();
    while (next.length < width) next.push("");
    return `| ${next.join(" | ")} |`;
  };
  return [pad(header), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...body.map(pad)].join("\n");
}

function renderQuote(el: Element, loss: FormatLoss): string {
  const inner = renderBlocks([...el.childNodes], loss).replace(/\n$/, "");
  return inner.split("\n").map((line) => `> ${line}`).join("\n");
}

function renderPre(el: Element): string {
  const code = el.querySelector("code") || el;
  const lang = ((code.getAttribute("class") || "").match(/language-([\w#+-]+)/) || [])[1] || "";
  const text = (code.textContent || "").replace(/\n$/, "");
  const fence = codeFence(text, 3);
  return `${fence}${lang}\n${text}\n${fence}`;
}

function renderBlocks(nodes: Node[], loss: FormatLoss): string {
  let out = "";
  const push = (block: string) => {
    out += `${block.replace(/\n$/, "")}\n\n`;
  };
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || "").trim();
      if (text) push(escapeInline(text));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if ((tag === "p" || tag === "div") && isEmptyBlock(el)) {
      out += "\n";
      continue;
    }
    if (tag === "p" || tag === "div") push(renderInline(el, loss));
    else if (/^h[1-6]$/.test(tag)) push(`${"#".repeat(Number(tag[1]))} ${renderInline(el, loss).trim()}`);
    else if (tag === "ul") push(renderList(el, false, loss, ""));
    else if (tag === "ol") push(renderList(el, true, loss, ""));
    else if (tag === "blockquote") push(renderQuote(el, loss));
    else if (tag === "pre") push(renderPre(el));
    else if (tag === "table") push(renderTable(el, loss));
    else push(renderInline(el, loss));
  }
  return out;
}

export function htmlToMarkdown(html: string): { markdown: string; loss: FormatLoss } {
  if (!html || !looksLikeStoredHtml(html)) return { markdown: html || "", loss: EMPTY_LOSS() };
  const doc = new DOMParser().parseFromString(html, "text/html");
  const loss = EMPTY_LOSS();
  const markdown = renderBlocks([...doc.body.childNodes], loss).replace(/(^|[^\n])\n+$/, "$1\n");
  return { markdown: markdown === "\n" ? "" : markdown, loss };
}

export function buildPreMigrationSnapshot(notes: NoteRecord[], now = new Date()): MigrationSnapshot {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return {
    filename: `notes-md-migration-${stamp}.json`,
    body: JSON.stringify({ version: 1, created_at: now.toISOString(), notes }, null, 2),
  };
}

export function migrateNotes(notes: NoteRecord[], now = new Date()): {
  notes: NoteRecord[];
  changed: number;
  loss: FormatLoss;
  snapshot: MigrationSnapshot;
} {
  const snapshot = buildPreMigrationSnapshot(notes, now);
  const loss = EMPTY_LOSS();
  let changed = 0;
  const next = notes.map((note) => {
    const converted = htmlToMarkdown(note.content);
    loss.underline += converted.loss.underline;
    loss.textColor += converted.loss.textColor;
    if (converted.markdown !== note.content) changed += 1;
    return { ...note, content: converted.markdown };
  });
  return { notes: next, changed, loss, snapshot };
}
