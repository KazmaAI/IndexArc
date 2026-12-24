// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { htmlToMarkdown, migrateNotes } from "./noteMarkdown";

function textNodes(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  let node = walker.nextNode();
  while (node) {
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (text) out.push(text);
    node = walker.nextNode();
  }
  return out;
}

describe("html to canonical markdown", () => {
  it("keeps headings, breaks, blank lines, and mixed Arabic and English", () => {
    const html = "<h1>عنوان</h1><p>Hello مرحبا</p><p>line<br>next</p><p></p><p>after</p>";
    const { markdown, loss } = htmlToMarkdown(html);
    expect(markdown).toBe("# عنوان\n\nHello مرحبا\n\nline  \nnext\n\n\nafter\n");
    expect(loss).toEqual({ underline: 0, textColor: 0 });
    expect(markdown).toContain("Hello مرحبا");
    expect(markdown).toContain("عنوان");
  });

  it("maps lists, tasks, quotes, tables, and fenced code without dropping words", () => {
    const html = [
      "<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul>",
      "<ol><li>first</li><li>second</li></ol>",
      '<ul data-type="taskList"><li data-checked="true"><p>done</p></li><li data-checked="false"><p>open</p></li></ul>',
      "<blockquote><p>quoted</p></blockquote>",
      "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>",
      '<pre><code class="language-ts">const n = 1</code></pre>',
    ].join("");
    const { markdown } = htmlToMarkdown(html);
    expect(markdown).toContain("- one\n- two\n  - nested");
    expect(markdown).toContain("1. first\n2. second");
    expect(markdown).toContain("- [x] done");
    expect(markdown).toContain("- [ ] open");
    expect(markdown).toContain("> quoted");
    expect(markdown).toContain("| A | B |\n| --- | --- |\n| 1 | 2 |");
    expect(markdown).toContain("```ts\nconst n = 1\n```");
    for (const text of textNodes(html)) expect(markdown).toContain(text);
  });

  it("turns highlight and strike into markdown and reports retired marks", () => {
    const html = '<p><mark>glow</mark> <s>old</s> <del>gone</del> <u>keep</u> <span style="color:#ff0000">ink</span></p>';
    const { markdown, loss } = htmlToMarkdown(html);
    expect(markdown).toBe("==glow== ~~old~~ ~~gone~~ keep ink\n");
    expect(loss).toEqual({ underline: 1, textColor: 1 });
    for (const text of textNodes(html)) expect(markdown).toContain(text);
  });

  it("fences code that contains backticks so it stays code", () => {
    expect(htmlToMarkdown("<p><code>a`b</code> <code>`x`</code> <code>c\\d</code></p>").markdown).toBe("``a`b`` `` `x` `` `c\\d`\n");
    expect(htmlToMarkdown("<pre><code>```js\n1\n```</code></pre>").markdown).toBe("````\n```js\n1\n```\n````\n");
  });

  it("snapshots the original notes and converts only once", () => {
    const notes = [
      { id: "a", title: "A", content: "<p><u>kept</u></p>" },
      { id: "b", title: "B", content: "already markdown" },
    ];
    const first = migrateNotes(notes, new Date("2026-12-06T00:00:00.000Z"));
    expect(first.changed).toBe(1);
    expect(first.loss.underline).toBe(1);
    expect(first.notes[0].content).toBe("kept\n");
    expect(first.notes[1].content).toBe("already markdown");
    expect(first.snapshot.filename).toContain("notes-md-migration-");
    expect(JSON.parse(first.snapshot.body).notes[0].content).toBe("<p><u>kept</u></p>");
    const second = migrateNotes(first.notes);
    expect(second.changed).toBe(0);
    expect(second.notes).toEqual(first.notes);
  });
});
