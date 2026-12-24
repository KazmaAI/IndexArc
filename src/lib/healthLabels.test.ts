import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { translations } from "../utils/i18n";
import { healthLabel } from "./healthLabels";

const ar = (key: keyof typeof translations.ar) => translations.ar[key];
const en = (key: keyof typeof translations.en) => translations.en[key];

// The checks the server really sends, read from its source.
const source = fs.readFileSync("server/routes/misc.ts", "utf8");
const checks = [...source.matchAll(/id: "([^"]+)",\s+label: "([^"]+)",\s+severity:/g)].map((m) => ({ id: m[1], label: m[2] }));

describe("healthLabel", () => {
  it("names every server check in Arabic, and keeps the English wording", () => {
    expect(checks.length).toBeGreaterThanOrEqual(11);
    for (const c of checks) {
      expect(healthLabel(c, ar), c.id).toMatch(/[\u0600-\u06FF]/);
      expect(healthLabel(c, en), c.id).toBe(c.label);
    }
  });

  it("falls back to the server's label for an unknown check", () => {
    expect(healthLabel({ id: "new-check", label: "Something new" }, ar)).toBe("Something new");
    expect(healthLabel({ id: "constructor", label: "Odd id" }, ar)).toBe("Odd id");
  });
});
