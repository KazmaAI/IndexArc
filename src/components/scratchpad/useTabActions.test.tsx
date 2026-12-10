// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScratchTab } from "../../types";
import { useTabActions } from "./useTabActions";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("addTabWithTitle", () => {
  it("creates an explicitly titled note and opens it without using app", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    let actions!: ReturnType<typeof useTabActions>;
    let tabs: ScratchTab[] = [];
    let activeId = "";
    let id = "";

    function Harness() {
      const [state, setTabs] = React.useState<ScratchTab[]>([]);
      tabs = state;
      actions = useTabActions({
        activeId,
        setActiveId: (value) => { activeId = typeof value === "function" ? value(activeId) : value; },
        setDetections: () => {},
        setRephraseUndo: () => {},
        setStatus: () => {},
        setTabs,
        t: (key) => key,
        tabs: state,
        titleTouched: { current: {} },
      });
      return null;
    }

    await act(async () => root.render(<Harness />));
    await act(async () => { id = actions.addTabWithTitle("ملاحظات"); });
    expect(tabs).toEqual([{ id, title: "ملاحظات", content: "", title_custom: true }]);
    expect(tabs[0].app).toBeUndefined();
    expect(activeId).toBe(id);
    await act(async () => root.unmount());
    host.remove();
  });

  it("a tab created while a delete is in flight survives the empty-notebook replacement", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    let actions!: ReturnType<typeof useTabActions>;
    let tabs: ScratchTab[] = [{ id: "only", title: "only", content: "" } as ScratchTab];
    let activeId = "only";
    let resolveDelete: (v: any) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise((res) => { resolveDelete = res; })));
    vi.stubGlobal("confirm", () => true);

    function Harness() {
      const [state, setTabs] = React.useState<ScratchTab[]>(tabs);
      tabs = state;
      actions = useTabActions({
        activeId,
        setActiveId: (value) => { activeId = typeof value === "function" ? value(activeId) : value; },
        setDetections: () => {},
        setRephraseUndo: () => {},
        setStatus: () => {},
        setTabs,
        t: (key) => key,
        tabs: state,
        titleTouched: { current: {} },
      });
      return null;
    }

    await act(async () => root.render(<Harness />));
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = actions.closeTab("only", true);
    });
    // User creates a new tab while the DELETE is in flight.
    let createdId = "";
    await act(async () => {
      createdId = actions.addTabWithTitle("created-during-delete");
    });
    await act(async () => {
      resolveDelete({ ok: true, status: 200, json: async () => ({}) });
      await pending;
    });

    expect(tabs.map((t) => t.id)).toEqual([createdId]);
    expect(tabs[0].title).toBe("created-during-delete");
    await act(async () => root.unmount());
    host.remove();
  });
});
