// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EntryCard } from "./EntryCard";
import type { VaultEntry } from "../types";

const secret = "sk-test-secret-value";
function makeEntry(value = secret, family: VaultEntry["family"] = "secret"): VaultEntry {
  return { id: "id", value, name: "OpenAI key", type: "openai api key", raw_fragment: value, labels: [], type_aliases: [], status: "saved", family, created_at: "", updated_at: "" };
}
async function renderEntry(value?: string) {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  await act(async () => root.render(<EntryCard entry={makeEntry(value)} onOpenClarify={() => {}} onDeleteEntry={async () => {}} settings={null} />));
  return { host, root };
}
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe("on-demand key verification renderer", () => {
  it("shows no Test action + makes no calls for unsupported entries", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); const { host, root } = await renderEntry("ordinary note");
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Test")).toBe(false); expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("runs verification only after explicit Test + shows Invalid (401)", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ testable: true, valid: false, status: 401, checked_at: new Date().toISOString() }) }));
    vi.stubGlobal("fetch", fetchMock); const { host, root } = await renderEntry();
    expect(fetchMock).not.toHaveBeenCalled(); // no load/unlock/background verification
    const testButton = [...host.querySelectorAll("button")].find((button) => button.textContent === "Test")!;
    await act(async () => testButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe("/api/entries/id/verify");
    expect(host.textContent).toContain("Invalid (401)"); expect(host.textContent).not.toContain(secret.slice(4));
    await act(async () => root.unmount());
  });
});
