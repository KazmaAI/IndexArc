import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EntryCard } from "./EntryCard";
import type { VaultEntry } from "../types";

function entry(family: VaultEntry["family"]): VaultEntry {
  return {
    id: "entry-1",
    value: "sensitive-value-12345",
    type: "unidentified",
    name: "Example",
    raw_fragment: "sensitive-value-12345",
    labels: [],
    type_aliases: [],
    status: family === "unknown" ? "needs_review" : "saved",
    family,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function render(family: VaultEntry["family"]): string {
  return renderToStaticMarkup(
    <EntryCard
      entry={entry(family)}
      onOpenClarify={() => {}}
      onDeleteEntry={async () => {}}
      settings={null}
    />,
  );
}

describe("EntryCard secret masking", () => {
  it.each(["secret", "unknown"] as const)("masks family=%s by default", (family) => {
    const html = render(family);
    expect(html).not.toContain("sensitive-value-12345");
    expect(html).toContain("••••••••••••••••••••••••");
  });

  it("does not mask ordinary commands", () => {
    expect(render("command")).toContain("sensitive-value-12345");
  });
});
