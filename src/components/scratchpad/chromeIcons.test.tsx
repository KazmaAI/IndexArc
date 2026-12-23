// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SavedBadge } from "../settings/fields";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FORBIDDEN = ["📌", "📍", "🔒", "🛡", "🔓", "🙈", "👁", "🗣", "💼", "⚙", "✂", "📜", "😊", "⚠", "❝", "✓", "✕"];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(tsx|ts)$/.test(name) && !name.includes(".test.")) out.push(path);
  }
  return out;
}

describe("lucide chrome", () => {
  it("keeps pictorial emoji out of interface source", () => {
    const hits: string[] = [];
    for (const file of walk(join("src"))) {
      const text = readFileSync(file, "utf8");
      for (const glyph of FORBIDDEN) {
        if (text.includes(glyph)) hits.push(`${file} contains ${glyph}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("renders the saved badge as an icon, not a check glyph", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<SavedBadge ok t={() => "saved"} />);
    });
    expect(host.querySelector("svg")).toBeTruthy();
    expect(host.textContent).toContain("saved");
    expect(host.textContent).not.toContain("✓");
    await act(async () => root.unmount());
    host.remove();
  });
});
