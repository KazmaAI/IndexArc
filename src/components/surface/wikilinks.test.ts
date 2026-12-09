import { describe, expect, it } from "vitest";
import { backlinksFor, parseWikilinks, suggestTitles } from "./wikilinks";

describe("wikilinks", () => {
  const notes = [
    { title: "Alpha", content: "See [[Beta]] and [[Gamma]]." },
    { title: "Beta", content: "Back to [[Alpha]]." },
    { title: "Gamma", content: "No links." },
  ];

  it("parses unique titles and finds backlinks", () => {
    expect(parseWikilinks(notes[0].content)).toEqual(["Beta", "Gamma"]);
    expect(parseWikilinks("[[Alpha]] and [[Alpha]]")).toEqual(["Alpha"]);
    expect(backlinksFor(notes, "Alpha")).toEqual(["Beta"]);
    expect(backlinksFor(notes, "Gamma")).toEqual(["Alpha"]);
  });

  it("suggests titles by prefix or substring, including Arabic", () => {
    expect(suggestTitles(["ملاحظات", "Meeting", "Mail"], "me")).toEqual(["Meeting"]);
    expect(suggestTitles(["ملاحظات", "Meeting"], "ملاح")).toEqual(["ملاحظات"]);
  });

  it("matches English + Arabic titles case-insensitively after trimming", () => {
    const linked = [
      { title: "Other", content: "[[meeting notes]]" },
      { title: "ملاحظات", content: "[[ملاحظات]]" },
      { title: "Another", content: "[[MEETING NOTES]]" },
    ];
    expect(backlinksFor(linked, "MEETING NOTES")).toEqual(["Other", "Another"]);
    expect(backlinksFor([{ title: "Other", content: "[[ملاحظات]]" }], " ملاحظات ")).toEqual(["Other"]);
    expect(suggestTitles(["Meeting", "MEETING", "ملاحظات"], "meet")).toEqual(["Meeting", "MEETING"]);
  });

  it("ignores wikilinks inside code + pre + fenced code + inline code", () => {
    const html = "<p>[[Outside]]</p><code>[[Inline]]</code><pre><code>[[Pre]]</code></pre><p><code>[[Inline2]]</code></p>";
    expect(parseWikilinks(html)).toEqual(["Outside"]);
    expect(parseWikilinks("[[Outside]]\n```js\n[[Fence]]\n```\n`[[Inline]]`\n[[Inline2]]")).toEqual(["Outside", "Inline2"]);
    expect(backlinksFor([{ title: "A", content: html }], "Pre")).toEqual([]);
    expect(backlinksFor([{ title: "A", content: html }], "Outside")).toEqual(["A"]);
  });
});
