// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNoteActions } from "./useNoteActions";
import type { ScratchTab } from "../../types";

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
let actions: ReturnType<typeof useNoteActions> | null = null;

const contentRef = { current: {} as Record<string, string> };
const setContent = vi.fn();
const setStatus = vi.fn();

function Harness() {
  actions = useNoteActions({
    active: { id: "a", title: "Note", content: "<p>hello world</p>" } as ScratchTab,
    activeId: "a",
    detection: null as any,
    protectedIdsRef: { current: new Set<string>() },
    recordSnapshot: async () => {},
    rephraseUndo: {},
    setBusy: vi.fn(),
    setContent,
    setCopied: vi.fn(),
    setDetections: vi.fn(),
    setRephraseUndo: vi.fn(),
    setStatus,
    style: "professional" as any,
    t: ((key: string) => key) as any,
    contentRef,
  } as any);
  return null;
}

async function render() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<Harness />);
  });
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  actions = null;
  contentRef.current = {};
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("AI rewrite/proofread staleness guard", () => {
  it("does not apply rewrite when the note changed while the request was in flight", async () => {
    contentRef.current = { a: "<p>hello world</p>" };
    let resolveFetch: (v: any) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise((res) => { resolveFetch = res; })));
    await render();

    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = actions!.handleRephrase();
    });
    // User keeps typing while the LLM request is in flight.
    contentRef.current.a = "<p>hello world edited</p>";
    await act(async () => {
      resolveFetch({ ok: true, json: async () => ({ rewritten: "rewritten text" }) });
      await pending;
    });

    expect(setContent).not.toHaveBeenCalled();
    expect(setStatus).toHaveBeenCalledWith("scratchpad_ai_stale");
  });

  it("applies rewrite when the note is unchanged", async () => {
    contentRef.current = { a: "<p>hello world</p>" };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ rewritten: "rewritten text" }) })));
    await render();

    await act(async () => {
      await actions!.handleRephrase();
    });

    expect(setContent).toHaveBeenCalledWith("a", expect.stringContaining("rewritten text"));
  });
});
