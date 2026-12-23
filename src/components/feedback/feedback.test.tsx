// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmModal } from "../ConfirmModal";
import { FeedbackProvider, useFeedback } from "./FeedbackProvider";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  const proto = Element.prototype as Element & {
    hasPointerCapture?: (id: number) => boolean;
    setPointerCapture?: (id: number) => void;
    releasePointerCapture?: (id: number) => void;
    scrollIntoView?: (arg?: boolean | ScrollIntoViewOptions) => void;
  };
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

function Probe() {
  const { showToast, markCopied, isCopied } = useFeedback();
  return (
    <div>
      <button type="button" onClick={() => showToast("Saved note", "success")}>toast</button>
      <button type="button" onClick={() => markCopied("secret", "Copied secret")}>copy</button>
      <span data-testid="flag">{isCopied("secret") ? "copied" : "idle"}</span>
    </div>
  );
}

describe("feedback and confirm dialog", () => {
  it("shows one toast and an inline copied mark", async () => {
    vi.useFakeTimers();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<FeedbackProvider><Probe /></FeedbackProvider>);
    });
    const buttons = host.querySelectorAll("button");
    await act(async () => {
      buttons[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      buttons[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Saved note");
    expect(document.body.textContent).toContain("Copied secret");
    expect(host.querySelector("[data-testid=flag]")?.textContent).toBe("copied");
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(host.querySelector("[data-testid=flag]")?.textContent).toBe("idle");
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("traps a confirm dialog and closes it on Escape", async () => {
    const onClose = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <ConfirmModal isOpen onClose={onClose} onConfirm={() => {}} title="Delete vault" message="This removes it" />,
      );
    });
    const dialog = document.querySelector("[role=dialog]");
    expect(dialog?.textContent).toContain("Delete vault");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
    await act(async () => root.unmount());
    host.remove();
  });
});
