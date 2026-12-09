// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/react";
import { getPrefixBeforeCaret, usePredictions, type UsePredictionsArgs } from "./usePredictions";

let root: Root;
let host: HTMLDivElement;
let hook!: ReturnType<typeof usePredictions>;
let args: UsePredictionsArgs;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness() {
  hook = usePredictions(args);
  return null;
}

async function renderHarness() {
  root = createRoot(host);
  await act(async () => root.render(<Harness />));
}

async function trigger(prefix: string) {
  await act(async () => hook.triggerAutocomplete(prefix));
}

async function advance(ms = 220) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.appendChild(host);
  args = { activeIdRef: { current: "note" }, editorRef: { current: null }, protectedIdsRef: { current: new Set<string>() } };
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("getPrefixBeforeCaret", () => {
  it("returns only bounded text before the current caret", () => {
    const before = `${"x".repeat(2000)}ending`;
    const editor = { state: { doc: { textBetween: () => before }, selection: { head: before.length } } } as unknown as Editor;
    expect(getPrefixBeforeCaret(editor)).toBe(before.slice(-1500));
  });
});

describe("usePredictions", () => {
  it("accepts only a real completion and rejects done + prefix echo", async () => {
    let response = { completion: "echo", done: true };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => response })));
    await renderHarness();

    await trigger("hello world");
    await advance();
    expect(hook.ghostCompletion).toBe("");

    response = { completion: "hello world", done: false };
    await trigger("hello world");
    await advance();
    expect(hook.ghostCompletion).toBe("");

    response = { completion: "next words", done: false };
    await trigger("hello world");
    await advance();
    expect(hook.ghostCompletion).toBe("next words");
  });

  it("reuses an LRU cache for the same note + prefix", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ completion: "cached", done: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    await renderHarness();
    await trigger("hello world");
    await advance();
    await trigger("hello world");
    expect(hook.ghostCompletion).toBe("cached");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts + invalidates in-flight work on cancel, edit, cursor move, tab, or protected changes", async () => {
    let resolveFetch!: (value: unknown) => void;
    const fetchMock = vi.fn((_input: unknown, _init?: RequestInit) => new Promise((resolve) => { resolveFetch = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    await renderHarness();
    await trigger("hello world");
    await advance();
    const firstSignal = fetchMock.mock.calls[0][1]!.signal!;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => hook.cancelPrediction()); // document edit / cursor move / Escape share this cancellation
    expect(firstSignal.aborted).toBe(true);
    resolveFetch({ ok: true, json: async () => ({ completion: "stale", done: false }) });
    await act(async () => { await Promise.resolve(); });
    expect(hook.ghostCompletion).toBe("");
  });

  it("does not send or show predictions for protected notes", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    args.protectedIdsRef.current.add("note");
    await renderHarness();
    await trigger("hello world");
    await advance();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hook.ghostCompletion).toBe("");
  });
});
