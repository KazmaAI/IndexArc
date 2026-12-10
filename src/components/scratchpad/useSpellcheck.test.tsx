// @vitest-environment jsdom
import React, { act, useRef } from "react";
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorContent } from "@tiptap/react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSpellcheck } from "./useSpellcheck";
import type { ScratchTab } from "../../types";

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
let tiptap: Editor | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  tiptap?.destroy();
  host?.remove();
  root = null;
  host = null;
  tiptap = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ onReady }: { onReady: (api: ReturnType<typeof useSpellcheck>) => void }) {
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  const recomputeSpellRectsRef = useRef<() => void>(() => {});
  const [editor] = React.useState(() =>
    new Editor({
      extensions: [StarterKit],
      content: "<p>hello wrold plain</p>",
    })
  );
  tiptap = editor;
  const api = useSpellcheck({
    active: { id: "a", title: "Note", content: "<p>hello wrold plain</p>" } as ScratchTab,
    editorRef: editorWrapRef as any,
    recomputeSpellRectsRef,
    setStatus: () => {},
    settings: null,
    tiptap: editor,
    triggerAutocomplete: () => {},
  });
  onReady(api);
  return (
    <div ref={editorWrapRef}>
      <EditorContent editor={editor} />
    </div>
  );
}

describe("spellcheck suggestion staleness", () => {
  it("refuses to apply a suggestion when the captured word changed underneath", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ suggestions: ["world"] }) })));
    let api: ReturnType<typeof useSpellcheck> | null = null;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness onReady={(a) => { api = a; }} />);
    });
    expect(tiptap).toBeTruthy();

    // Capture a DOM range over "wrold" like the context menu does.
    const pm = tiptap!.view.dom;
    const textNode = [...pm.querySelectorAll("p")][0].firstChild as Text;
    const start = textNode.textContent!.indexOf("wrold");
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + "wrold".length);

    await act(async () => {
      tiptap!.commands.setContent("<p>hello zebra plain</p>", { emitUpdate: false });
    });

    // Capture PM positions at right-click time (before the doc change).
    const view = tiptap!.view;
    const from = view.posAtDOM(range.startContainer, range.startOffset);
    const to = view.posAtDOM(range.endContainer, range.endOffset);
    await act(async () => {
      api!.setContextMenu({
        x: 0, y: 0, word: "wrold", range, from, to, suggestions: ["world"], loading: false,
      } as any);
    });
    await act(async () => {
      api!.handleApplySuggestion("world");
    });

    expect(tiptap!.getText()).toContain("zebra");
    expect(tiptap!.getText()).not.toContain("world");
  });
});
