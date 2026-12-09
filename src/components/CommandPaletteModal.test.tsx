// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPaletteModal, type PaletteCommand } from "./CommandPaletteModal";
import type { ScratchTab, VaultEntry } from "../types";

let root: Root;
let host: HTMLDivElement;
let onCommand: ReturnType<typeof vi.fn<(command: PaletteCommand, query: string) => void>>;
let onOpenScratchpad: ReturnType<typeof vi.fn<(id: string) => void>>;

const tabs: ScratchTab[] = [
  { id: "plain", title: "Plain", content: "<p>alpha <strong>bravo</strong> charlie</p>" },
  { id: "protected", title: "Protected note", content: "<p>alpha protected secret</p>", protected: true },
  { id: "arabic", title: "ملاحظات", content: "<p>مرحبا <strong>بالعالم</strong></p>" },
];

async function renderPalette(entries: VaultEntry[] = []) {
  root = createRoot(host);
  await act(async () => root.render(
    <CommandPaletteModal
      isOpen
      onOpen={() => {}}
      onClose={() => {}}
      entries={entries}
      onSelectEntry={() => {}}
      onNavigateTab={() => {}}
      scratchpadTabs={tabs}
      onOpenScratchpad={onOpenScratchpad}
      onCommand={onCommand}
      settings={null}
    />,
  ));
}

async function typeQuery(value: string) {
  const input = document.body.querySelector<HTMLInputElement>("input[data-autofocus]")!;
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    nativeSetter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clickText(text: string) {
  const buttons = [...document.body.querySelectorAll("button")];
  const button = buttons.find((candidate) => candidate.textContent?.includes(text))!;
  expect(button, `button containing ${text}`).toBeTruthy();
  await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
}

beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); onCommand = vi.fn(); onOpenScratchpad = vi.fn(); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => { if (root) await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

describe("Ctrl/Cmd+K palette", () => {
  it("indexes active scratchpad titles + snippets, excluding protected bodies; supports English + Arabic", async () => {
    await renderPalette();
    await typeQuery("bravo charlie");
    expect(document.body.textContent).toContain("Plain");
    expect(document.body.textContent).toContain("alpha bravo charlie");
    expect(document.body.textContent).not.toContain("alpha protected secret");
    await typeQuery("alpha protected secret");
    expect(document.body.textContent).not.toContain("alpha protected secret");
    await typeQuery("مرحبا بالعالم");
    expect(document.body.textContent).toContain("ملاحظات");
  });

  it("renders instant actions + runs commands with current query", async () => {
    await renderPalette();
    const actions = [
      ["Today's Daily Note", "today"],
      ["New Note", "new"],
      ["Copy Secret", "copy-secret"],
      ["Scan `.env` / Paste", "scan-env"],
      ["Ask Ollama / AI", "ask"],
    ] as const;
    for (const [label, command] of actions) {
      await typeQuery("hello");
      await clickText(label);
      expect(onCommand).toHaveBeenCalledWith(command, "hello");
    }
  });
});
