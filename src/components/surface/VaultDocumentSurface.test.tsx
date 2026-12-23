// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { countText, VaultDocumentSurface } from "./VaultDocumentSurface";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("VaultDocumentSurface", () => {
  it("counts lines, words, and characters", () => {
    expect(countText("Hello مرحبا\nsecond")).toEqual({ lines: 2, words: 3, chars: [..."Hello مرحبا\nsecond"].length });
    expect(countText("")).toEqual({ lines: 0, words: 0, chars: 0 });
  });

  it("stays read-only until disk editing is enabled", async () => {
    const onEnable = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <VaultDocumentSurface name="notes.md" path="C:/notes.md" formatLabel="md" text={"a\nb"} lens="rich" canEdit editing={false} onEnableEditing={onEnable} />,
      );
    });
    expect(host.textContent).toContain("Viewing");
    expect(host.textContent).toContain("2");
    const button = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Enable disk editing"));
    await act(async () => { button?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onEnable).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
    host.remove();
  });
});
