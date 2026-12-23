import { describe, expect, it } from "vitest";
import { createRequire } from "module";
import path from "path";

const require = createRequire(import.meta.url);
const { classifyDocPath } = require("./doc-files.cjs");

const root = path.resolve("/vault/root");

describe("classifyDocPath", () => {
  it("allows a markdown file outside the vault", () => {
    const r = classifyDocPath(root, path.resolve("/notes/sprint.md"));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.editable).toBe(true);
  });

  it("allows json and yaml as editable text", () => {
    const json = classifyDocPath(root, path.resolve("/notes/a.json"));
    const yaml = classifyDocPath(root, path.resolve("/notes/a.yaml"));
    expect(json.ok && json.editable).toBe(true);
    expect(yaml.ok && yaml.editable).toBe(true);
  });

  it("allows pdf, word and spreadsheet files as read-only", () => {
    for (const ext of [".pdf", ".docx", ".xlsx"]) {
      const r = classifyDocPath(root, path.resolve(`/notes/a${ext}`));
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.editable).toBe(false);
    }
  });

  it("allows json lines files as editable text", () => {
    const r = classifyDocPath(root, path.resolve("/notes/a.jsonl"));
    expect(r.ok && r.editable).toBe(true);
  });

  it("refuses the vault directory and unknown types", () => {
    expect(classifyDocPath(root, path.join(root, "data", "scratchpad.json")).ok).toBe(false);
    expect(classifyDocPath(root, path.resolve("/notes/a.exe")).ok).toBe(false);
    expect(classifyDocPath(root, "bad\0path").ok).toBe(false);
  });
});

describe("resolveWriteTarget", () => {
  const fs = require("fs") as typeof import("fs");
  const os = require("os") as typeof import("os");
  const nodePath = require("path") as typeof import("path");
  const { resolveWriteTarget } = require("./doc-files.cjs");

  function sandbox() {
    const base = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), "indexarc-docwrite-")));
    const vault = nodePath.join(base, "vault");
    const docs = nodePath.join(base, "docs");
    fs.mkdirSync(nodePath.join(vault, "data"), { recursive: true });
    fs.mkdirSync(docs);
    return { base, vault, docs };
  }

  it("allows a new or existing text file outside the vault", () => {
    const { base, vault, docs } = sandbox();
    try {
      const fresh = nodePath.join(docs, "new.md");
      expect(resolveWriteTarget(vault, fresh)).toEqual({ ok: true, path: fresh, exists: false });
      fs.writeFileSync(fresh, "x");
      expect(resolveWriteTarget(vault, fresh)).toEqual({ ok: true, path: fresh, exists: true });
      expect(resolveWriteTarget(vault, nodePath.join(docs, "a.pdf"))).toEqual({ ok: false, reason: "readonly" });
      expect(resolveWriteTarget(vault, nodePath.join(docs, "missing-folder", "a.md"))).toEqual({ ok: false, reason: "path" });
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("refuses a new file whose parent folder is a link into the vault", () => {
    const { base, vault, docs } = sandbox();
    try {
      const link = nodePath.join(docs, "shortcut");
      fs.symlinkSync(nodePath.join(vault, "data"), link, "junction");
      expect(resolveWriteTarget(vault, nodePath.join(link, "planted.json"))).toEqual({ ok: false, reason: "vault" });
      fs.writeFileSync(nodePath.join(vault, "data", "vault.json"), "{}");
      expect(resolveWriteTarget(vault, nodePath.join(link, "vault.json"))).toEqual({ ok: false, reason: "vault" });
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
