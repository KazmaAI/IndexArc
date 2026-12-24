// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { smartFormatParagraphs } from "./noteTabs";

describe("smartFormatParagraphs", () => {
  it("keeps text that shows an entity as it is written", () => {
    expect(smartFormatParagraphs("<p>type &amp;lt;br&amp;gt; here</p>")).toBe("<p>type &amp;lt;br&amp;gt; here</p>");
  });

  it("splits blocks into paragraphs and escapes markup characters", () => {
    expect(smartFormatParagraphs("<p>a &lt; b</p><p>c &amp; d</p>")).toBe("<p>a &lt; b</p><p>c &amp; d</p>");
  });
});
