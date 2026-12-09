// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { NoteToolbar } from "./NoteToolbar";
import { FeedbackProvider } from "../feedback/FeedbackProvider";

describe("NoteToolbar Markdown export", () => {
  it("exposes Export as `.md`", async () => {
    const noop = () => {};
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => root.render(
      <FeedbackProvider>
        <NoteToolbar
          appPicker={null} b={{}} copied={false} hasSecret={false} hasText isProtected={false}
          proofreaderOn={false} enablePredictions={false} canCompare={false} canUndoRephrase={false}
          style="professional" setStyle={noop} onSaveToApp={noop} onSaveSecret={noop} onSaveNote={noop}
          onCopy={noop} onExportMarkdown={noop} onDetect={noop} onProofread={noop} onRephrase={noop}
          onUndoRephrase={noop} onFormat={noop} onTogglePredictions={noop} onHistory={noop} onCompare={noop}
          onRescue={noop} onClear={noop} t={(key) => key}
        />
      </FeedbackProvider>,
    ));
    const trigger = document.body.querySelector<HTMLButtonElement>("button[aria-label='notes_more']")!;
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(document.body.textContent).toContain("Export as `.md`");
    await act(async () => root.unmount());
    host.remove();
  });
});
