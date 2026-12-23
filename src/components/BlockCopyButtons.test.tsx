// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { BlockCopyButtons } from "./BlockCopyButtons";
import type { TranslationDict } from "../utils/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { copyTextToClipboard } = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(async (_text: string, _opts?: unknown) => true),
}));
vi.mock("../lib/clipboard", () => ({ copyTextToClipboard }));

const t = ((key: keyof TranslationDict) => key) as (key: keyof TranslationDict) => string;

async function mount() {
  const contentRef = createRef<HTMLDivElement>();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <div style={{ position: "relative" }}>
        <div ref={contentRef}>
          <blockquote>
            <p>prompt one</p>
            <p>line two</p>
            <pre>nested code belongs to the quote</pre>
          </blockquote>
          <pre>code block</pre>
          <p>plain paragraph</p>
        </div>
        <BlockCopyButtons contentRef={contentRef} mode="scroll" t={t} />
      </div>
    );
  });
  // Measurement runs through requestAnimationFrame.
  for (let i = 0; i < 20 && !host.querySelector("[data-block-copy-idx]"); i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  return { host, root };
}

describe("BlockCopyButtons", () => {
  it("puts a button on each top-level blockquote/pre, not on paragraphs", async () => {
    const { host, root } = await mount();
    const buttons = host.querySelectorAll("[data-block-copy-idx]");
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute("aria-label")).toMatch(/^copy_block 1: prompt one$/);
    expect(buttons[1].getAttribute("aria-label")).toMatch(/^copy_block 2: code block$/);
    act(() => root.unmount());
  });

  it("shows the button on hover and copies the clean block text", async () => {
    copyTextToClipboard.mockClear();
    const { host, root } = await mount();
    const quote = host.querySelector("blockquote")!;
    const button = host.querySelector("[data-block-copy-idx='0']") as HTMLButtonElement;
    expect((button.style as CSSStyleDeclaration).opacity).toBe("0");

    await act(async () => {
      quote.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    expect((button.style as CSSStyleDeclaration).opacity).toBe("1");

    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(copyTextToClipboard).toHaveBeenCalledTimes(1);
    expect(copyTextToClipboard.mock.calls[0][0]).toBe("prompt one\nline two\nnested code belongs to the quote");
    act(() => root.unmount());
  });
});
