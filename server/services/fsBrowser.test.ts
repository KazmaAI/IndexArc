import { describe, it, expect, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { listDirectory, MAX_FS_LIST_ENTRIES } from "./fsBrowser.js";

// Audit 8.7: the folder picker must stay bounded on huge directories.
describe("listDirectory bounds", () => {
  const dirs: string[] = [];
  const mkTmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-fsbrowser-"));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it("lists a normal directory with truncated=false", async () => {
    const root = mkTmp();
    fs.mkdirSync(path.join(root, "b-dir"));
    fs.mkdirSync(path.join(root, "a-dir"));
    fs.writeFileSync(path.join(root, "file.txt"), "x");
    const r = await listDirectory(root);
    expect(r.truncated).toBe(false);
    expect(r.entries.map((e) => e.name)).toEqual(["a-dir", "b-dir"]);
  });

  it("caps oversized directories and reports truncation", async () => {
    const root = mkTmp();
    for (let i = 0; i < MAX_FS_LIST_ENTRIES + 500; i++) {
      fs.mkdirSync(path.join(root, `d${String(i).padStart(5, "0")}`));
    }
    const r = await listDirectory(root);
    expect(r.truncated).toBe(true);
    expect(r.entries.length).toBeLessThanOrEqual(MAX_FS_LIST_ENTRIES);
    expect(r.entries.length).toBeGreaterThan(0);
  }, 60_000);

  it("still throws for missing / non-directory paths", async () => {
    await expect(listDirectory(path.join(os.tmpdir(), "indexarc-does-not-exist-xyz"))).rejects.toThrow(/does not exist/);
    const root = mkTmp();
    const file = path.join(root, "f.txt");
    fs.writeFileSync(file, "x");
    await expect(listDirectory(file)).rejects.toThrow(/Not a directory/);
  });
});
