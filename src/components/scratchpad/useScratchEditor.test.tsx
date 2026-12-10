// @vitest-environment jsdom
import React, { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useScratchEditor } from "./useScratchEditor";
import type { ScratchTab, Settings } from "../../types";

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
let latestEditor: any = null;
let switchTab: (id: string) => void = () => {};

function Harness() {
  const [tabs, setTabs] = useState<ScratchTab[]>([
    { id: "a", title: "Alpha", content: "<p>alpha</p>" } as ScratchTab,
    { id: "b", title: "Bravo", content: "<p>bravo</p>" } as ScratchTab,
  ]);
  const [activeId, setActiveId] = useState("a");
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const contentRef = useRef<Record<string, string>>({});
  const editorHtmlRef = useRef<Record<string, string>>({});
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastActiveTabId = useRef("");
  const lastNonEmptyContentRef = useRef<Record<string, string>>({});
  const lastSnapshotTimeRef = useRef<Record<string, number>>({});
  const pastePlainRef = useRef(false);
  const titleTouched = useRef<Record<string, boolean>>({});
  const serverLoaded = useRef(true);

  switchTab = setActiveId;
  const onEditorTyping = (editor: any) => {
    const caret = editor.state.selection.head;
    const prefix = editor.state.doc.textBetween(0, caret, "\n", "\n").slice(-1500);
    if (!prefix.trim()) return;
    setTimeout(() => {
      void fetch("/api/autocomplete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prefix, maxTokens: 16, tab_id: activeIdRef.current }),
      }).catch(() => {});
    }, 220);
  };
  const { tiptap } = useScratchEditor({
    activeId,
    activeIdRef,
    bidiMode: "auto",
    contentRef,
    editorHtmlRef,
    editorRef,
    lastActiveTabId,
    lastNonEmptyContentRef,
    lastSnapshotTimeRef,
    pastePlainRef,
    recordSnapshot: async () => {},
    setClearedAlert: () => {},
    setSlashOpen: () => {},
    setTabs,
    settings: { ui_language: "en" } as Settings,
    tabs,
    tabsRef,
    titleTouched,
    serverLoaded,
    onEditorTyping,
  });
  latestEditor = tiptap;
  return null;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  latestEditor = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("per-tab undo isolation", () => {
  it("Ctrl+Z in tab B never resurrects tab A content", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness />);
    });
    const editorA = latestEditor;
    expect(editorA).toBeTruthy();
    expect(editorA.getText()).toContain("alpha");

    await act(async () => {
      editorA.chain().focus().insertContent(" AEDIT").run();
    });
    expect(editorA.getText()).toContain("AEDIT");

    await act(async () => {
      switchTab("b");
    });
    const editorB = latestEditor;
    expect(editorB.getText()).toContain("bravo");

    await act(async () => {
      editorB.chain().focus().insertContent(" BEDIT").run();
    });
    expect(editorB.getText()).toContain("BEDIT");

    await act(async () => {
      editorB.commands.undo();
    });
    await act(async () => {
      editorB.commands.undo();
    });

    const text = editorB.getText();
    expect(text).toContain("bravo");
    expect(text).not.toContain("alpha");
    expect(text).not.toContain("AEDIT");
  });

  it("typing triggers a debounced autocomplete request", async () => {
    // Let any debounced timer from the previous test drain first.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    const autocompleteCalls: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/autocomplete")) autocompleteCalls.push(JSON.parse((init?.body as string) || "{}"));
      return { ok: true, status: 200, json: async () => ({ completion: " world" }) } as any;
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness />);
    });
    const editor = latestEditor;
    await act(async () => {
      editor.chain().focus().insertContent("hello").run();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(autocompleteCalls.length).toBeGreaterThanOrEqual(1);
    expect(String(autocompleteCalls[0].prefix || "")).toContain("hello");
    await act(async () => root!.unmount());
    host.remove();
    root = null;
    host = null;
  });

  it("hostile rich paste is sanitized before insertion", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness />);
    });
    const editor = latestEditor;
    const view = editor.view;
    const store = new Map<string, string>([
      ["text/plain", "evil"],
      ["text/html", `<b>bold</b><img src="x" onerror="window.__pwned = true"><svg onload="window.__pwned = true"></svg><a href="javascript:alert(1)">click</a><script>window.__pwned = true</script>`],
    ]);
    const cd = {
      getData: (type: string) => store.get(type) ?? "",
      setData: (type: string, value: string) => void store.set(type, value),
      types: [...store.keys()],
      files: [],
      items: [],
    } as unknown as DataTransfer;
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", { value: cd });
    await act(async () => {
      const end = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection((view.state.selection.constructor as any).near(view.state.doc.resolve(end))));
      view.dom.dispatchEvent(event);
    });
    const html = editor.getHTML();
    expect((window as any).__pwned).toBeUndefined();
    expect(html.toLowerCase()).not.toContain("onerror");
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html.toLowerCase()).not.toContain("<img");
    expect(html.toLowerCase()).not.toContain("javascript:");
    expect(editor.getText()).toContain("bold");
    await act(async () => root!.unmount());
    host.remove();
    root = null;
    host = null;
  });
});
