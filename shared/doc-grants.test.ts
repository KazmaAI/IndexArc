import { describe, expect, it, afterEach } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";

const require = createRequire(import.meta.url);
const { createDocGrants } = require("./doc-grants.cjs");

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-grants-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// Stand-ins for safeStorage: reversible, and visibly not plaintext.
const encrypt = (text: string) => Buffer.from(text, "utf8").toString("hex");
const decrypt = (encoded: string) => Buffer.from(encoded, "hex").toString("utf8");

describe("document grants", () => {
  it("allows only paths that were granted", () => {
    const grants = createDocGrants();
    const file = path.join(tmp(), "notes.md");
    expect(grants.has(file)).toBe(false);
    grants.grant(file);
    expect(grants.has(file)).toBe(true);
    expect(grants.has(path.join(path.dirname(file), "other.md"))).toBe(false);
    expect(grants.has(path.join(path.dirname(file), ".", "notes.md"))).toBe(true);
    for (const bad of ["", "   ", "a\0b", null, undefined, 7]) expect(grants.has(bad)).toBe(false);
  });

  it("persists across restarts without storing the paths in plain text", () => {
    const dir = tmp();
    const store = path.join(dir, "state", "doc-grants.bin");
    const a = path.join(dir, "a.md");
    const b = path.join(dir, "b.json");
    createDocGrants({ file: store, encrypt, decrypt }).grant([a, b]);
    expect(fs.readFileSync(store, "utf8")).not.toContain("a.md");
    const again = createDocGrants({ file: store, encrypt, decrypt });
    expect(again.has(a)).toBe(true);
    expect(again.has(b)).toBe(true);
    expect(again.size()).toBe(2);
  });

  it("stays in memory when nothing can encrypt the list", () => {
    const dir = tmp();
    const store = path.join(dir, "doc-grants.bin");
    const grants = createDocGrants({ file: store, encrypt: () => null, decrypt });
    grants.grant(path.join(dir, "a.md"));
    expect(grants.has(path.join(dir, "a.md"))).toBe(true);
    expect(fs.existsSync(store)).toBe(false);
  });

  it("starts empty on an unreadable list and drops the oldest grant past the cap", () => {
    const dir = tmp();
    const store = path.join(dir, "doc-grants.bin");
    fs.writeFileSync(store, "not hex json");
    const grants = createDocGrants({ file: store, encrypt, decrypt, max: 3 });
    expect(grants.size()).toBe(0);
    const p = (n: number) => path.join(dir, `f${n}.md`);
    for (let i = 0; i < 4; i++) grants.grant(p(i));
    expect(grants.has(p(0))).toBe(false);
    expect(grants.has(p(3))).toBe(true);
    grants.grant(p(1)); // refreshed: now the newest
    grants.grant(p(9));
    expect(grants.has(p(1))).toBe(true);
    expect(grants.has(p(2))).toBe(false);
  });
});
