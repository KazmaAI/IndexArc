// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteDetailModal } from "./NoteDetailModal";
import type { VaultEntry } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function saveUnchanged(fields: Partial<VaultEntry>) {
  const entry = { id: "e1", type: "note", name: "Note", family: "note", labels: [], ...fields } as VaultEntry;
  const onSaveEntry = vi.fn(async (_id: string, _updates: Partial<VaultEntry>) => true);
  await act(async () => root.render(<NoteDetailModal entry={entry} isOpen onClose={() => {}} onSaveEntry={onSaveEntry} settings={null} />));
  const button = (re: RegExp) => [...document.querySelectorAll("button")].find((b) => re.test(`${b.textContent} ${b.title}`))!;
  await act(async () => button(/edit/i).click());
  await act(async () => button(/save/i).click());
  return onSaveEntry.mock.calls[0][1];
}

describe("saving an edited note", () => {
  it("keeps lines apart and decodes entities in the plain text", async () => {
    const html = "<p>user &amp; pass</p><p>a &lt; b</p>";
    const saved = await saveUnchanged({ raw_fragment: html, value: "user & pass\na < b", notes: "user & pass\na < b" });
    expect(saved).toMatchObject({ value: "user & pass\na < b", notes: "user & pass\na < b", raw_fragment: html });
  });

  it("does not delete text between < and > in a plain note", async () => {
    const text = "if a < b and c > d use List<String>";
    expect(await saveUnchanged({ raw_fragment: "", value: text, notes: text })).toMatchObject({ value: text, notes: text });
  });
});
