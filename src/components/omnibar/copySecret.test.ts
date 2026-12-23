import { describe, expect, it } from "vitest";
import { pickSecretToCopy } from "./copySecret";
import type { VaultEntry } from "../../types";

const entry = (name: string, extra: Partial<VaultEntry> = {}) =>
  ({ id: name, name, type: "api key", value: `value-of-${name}`, raw_fragment: "", labels: [], family: "secret", ...extra }) as unknown as VaultEntry;

describe("palette Copy Secret", () => {
  const entries = [entry("OpenAI key"), entry("Stripe key"), entry("stripe"), entry("A note", { family: "note" as VaultEntry["family"] })];

  it("copies nothing for an empty query", () => {
    expect(pickSecretToCopy(entries, "")).toEqual({ kind: "need-query" });
    expect(pickSecretToCopy(entries, "   ")).toEqual({ kind: "need-query" });
  });

  it("copies the one secret the query names", () => {
    expect(pickSecretToCopy(entries, "openai")).toMatchObject({ kind: "match", entry: { name: "OpenAI key" } });
  });

  it("prefers an exact name over a partial match", () => {
    expect(pickSecretToCopy(entries, "Stripe")).toMatchObject({ kind: "match", entry: { name: "stripe" } });
  });

  it("refuses a query that several secrets share, and never matches on the value", () => {
    expect(pickSecretToCopy(entries, "key")).toEqual({ kind: "ambiguous", count: 3 });
    expect(pickSecretToCopy(entries, "value-of")).toEqual({ kind: "none" });
    expect(pickSecretToCopy(entries, "a note")).toEqual({ kind: "none" });
  });
});
