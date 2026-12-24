import { describe, expect, it } from "vitest";
import { htmlToPlainText } from "./htmlText.js";

describe("server htmlToPlainText", () => {
  it("converts scratchpad markup to clean readable text", () => {
    expect(htmlToPlainText("<p>alpha <strong>bravo</strong> charlie</p><ul><li>delta</li><li>echo</li></ul>")).toBe(
      "alpha bravo charlie\n\ndelta\n\necho",
    );
  });

  it("handles blocks, line breaks, code, comments, and scripts without DOM", () => {
    const html = "<h1>Title</h1><p>one<br>two</p><pre><code>a &amp;&amp; b</code></pre><!-- hidden --><script>bad()</script>";
    const text = htmlToPlainText(html);
    expect(text).toContain("Title");
    expect(text).toContain("one\ntwo");
    expect(text).toContain("a && b");
    expect(text).not.toContain("bad()");
    expect(text).not.toContain("<");
  });

  it("drops hidden elements only when they are closed", () => {
    expect(htmlToPlainText("a<STYLE>x</style >b<!-- c -->d")).toBe("a b d");
    expect(htmlToPlainText("a<script>b<svg>c</svg>d")).toBe("ab d");
    expect(htmlToPlainText("a <!-- b")).toBe("a <!-- b");
    expect(htmlToPlainText("<p>1 < 2</p> and <p")).toBe("1 < 2\nand <p");
  });

  it.each(["<!--", "<script>", "<script ", "<p ", "<td "])("reads 2 MB of unclosed %s in linear time", (marker) => {
    const started = performance.now();
    htmlToPlainText(marker.repeat(Math.floor(2_000_000 / marker.length)));
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("decodes entities once, including numeric entities", () => {
    expect(htmlToPlainText("<p>&amp;lt; &amp; &lt; &#x41; &#65; &quot;</p>")).toBe("&lt; & < A A \"");
  });
});
