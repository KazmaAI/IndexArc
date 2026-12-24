import { describe, expect, it } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { associationPlan, needsRepair } = require("./file-assoc.cjs");

describe("associationPlan", () => {
  it("quotes the executable and keeps the file argument", () => {
    const plan = associationPlan("md", "C:\\Program Files\\IndexArc\\IndexArc.exe");
    expect(plan.exts).toContain(".md");
    expect(plan.id).toBe("IndexArc.md");
    expect(plan.command).toBe("\"C:\\Program Files\\IndexArc\\IndexArc.exe\" \"%1\"");
  });

  it("refuses an unknown kind", () => {
    expect(associationPlan("exe", "C:\\IndexArc.exe")).toBe(null);
  });
});

describe("needsRepair", () => {
  const plan = { command: '"C:\\App\\KazVault.exe" "%1"' };
  const old = '"C:\\App\\IndexArc.exe" "%1"';

  it("repairs a type whose program was renamed away", () => {
    expect(needsRepair(old, plan, () => false)).toBe(true);
  });

  it("leaves a type alone when it is off, current, or owned by another copy that still exists", () => {
    expect(needsRepair("", plan, () => false)).toBe(false);
    expect(needsRepair(plan.command, plan, () => false)).toBe(false);
    expect(needsRepair(old, plan, () => true)).toBe(false);
  });
});
