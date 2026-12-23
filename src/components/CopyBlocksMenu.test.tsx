// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { CopyBlocksMenu } from "./CopyBlocksMenu";
import type { CopyBlock } from "../lib/copyBlocks";
import type { TranslationDict } from "../utils/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { copyTextToClipboard } = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(async (_text: string, _opts?: unknown) => true),
}));
vi.mock("../lib/clipboard", () => ({ copyTextToClipboard }));

const t = ((key: keyof TranslationDict) => key) as (key: keyof TranslationDict) => string;

const blocks: CopyBlock[] = [
  { kind: "quote", text: "prompt one\nsecond line", preview: "prompt one", lines: 2, start: 0, end: 10 },
  { kind: "code", text: "code prompt", preview: "code prompt", lines: 1, start: 20, end: 30 },
];

async function mount(b: CopyBlock[], onResult?: (ok: boolean, block: CopyBlock, index: number) => void) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<CopyBlocksMenu blocks={b} t={t} onResult={onResult} />);
  });
  return { host, root };
}

const click = async (el: Element) => {
  await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
};

describe("CopyBlocksMenu", () => {
  it("renders nothing when the file has no quoted blocks", async () => {
    const { host, root } = await mount([]);
    expect(host.querySelector("button")).toBeNull();
    act(() => root.unmount());
  });

  it("lists each block with a preview and copies the clean text", async () => {
    copyTextToClipboard.mockClear();
    const onResult = vi.fn();
    const { host, root } = await mount(blocks, onResult);

    const trigger = [...host.querySelectorAll("button")].find((b) => /copy_block/.test(b.textContent || ""));
    expect(trigger?.textContent).toContain("(2)");
    await click(trigger!);

    // Panel is portalled to <body>, outside the host element.
    const copyButtons = [...document.body.querySelectorAll("button")].filter((b) =>
      /copy_block 1/.test(b.getAttribute("aria-label") || ""),
    );
    expect(copyButtons).toHaveLength(1);
    expect(document.body.textContent).toContain("prompt one");
    expect(document.body.textContent).toContain("#1");

    await click(copyButtons[0]);
    expect(copyTextToClipboard).toHaveBeenCalledTimes(1);
    expect(copyTextToClipboard.mock.calls[0][0]).toBe("prompt one\nsecond line");
    expect(onResult).toHaveBeenCalledWith(true, blocks[0], 0);
    act(() => root.unmount());
  });
});
