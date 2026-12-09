// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { ScratchTab } from "../../types";
import { useTabActions } from "./useTabActions";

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
});
