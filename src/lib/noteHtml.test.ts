// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { normalizePastedHtml } from "./noteHtml";

describe("normalizePastedHtml", () => {
  it("strips scripts, handlers, images, svg and javascript URLs", () => {
    const out = normalizePastedHtml(
      `<b>bold</b><img src="x" onerror="alert(1)"><svg onload="alert(1)"></svg><a href="javascript:alert(1)">click</a><script>alert(1)</script>`
    );
    const lower = out.toLowerCase();
    expect(lower).not.toContain("<script");
    expect(lower).not.toContain("<img");
    expect(lower).not.toContain("<svg");
    expect(lower).not.toContain("onerror");
    expect(lower).not.toContain("onload");
    expect(lower).not.toContain("javascript:");
    expect(out).toContain("bold");
    expect(out).toContain("click");
  });

  it("keeps normal rich formatting", () => {
    const out = normalizePastedHtml(`<p><strong>hi</strong> <em>there</em></p><ul><li>one</li></ul>`);
    expect(out).toContain("<strong>hi</strong>");
    expect(out).toContain("one");
  });
});
