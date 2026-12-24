import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const { loadSettingsKey } = createRequire(import.meta.url)("./settings-key.cjs");

let dir = "";
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-settings-key-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

// Stands in for safeStorage: a blob opens only under the profile that made it.
const profile = (name: string) => ({
  encrypt: (t: string) => Buffer.from(`${name}|${t}`),
  decrypt: (b: Buffer) => {
    const [who, text] = b.toString().split("|");
    if (who !== name) throw new Error("not decryptable");
    return text;
  },
});
const load = (name: string) => loadSettingsKey({ configDir: dir, ...profile(name), now: () => 123 });
const settings = (s: string) => fs.writeFileSync(path.join(dir, "settings.json"), s);
const keyFile = () => path.join(dir, "settings.key.enc");

describe("loadSettingsKey", () => {
  it("creates a key once and opens the same one afterwards", () => {
    const first = load("a");
    expect(first.status).toBe("created");
    expect(Buffer.from(first.key, "base64")).toHaveLength(32);
    expect(load("a")).toEqual({ key: first.key, status: "opened" });
  });

  it("replaces a key that no longer opens when no saved API key needs it, and keeps the old file", () => {
    load("a");
    const old = fs.readFileSync(keyFile());
    settings(JSON.stringify({ gemini_api_key: "", ui_language: "ar" }));
    const next = load("b");
    expect(next.status).toBe("replaced");
    expect(fs.readFileSync(path.join(dir, "settings.key.unreadable-123.enc"))).toEqual(old);
    expect(load("b")).toEqual({ key: next.key, status: "opened" });
  });

  it("never replaces a key that saved API keys still depend on", () => {
    load("a");
    const old = fs.readFileSync(keyFile());
    settings(JSON.stringify({ gemini_api_key: 'enc:v1:{"ciphertext":"x"}' }));
    expect(load("b")).toEqual({ key: null, status: "unreadable" });
    expect(fs.readFileSync(keyFile())).toEqual(old);
    expect(load("a").status).toBe("opened");
  });

  it("treats settings it cannot read as depending on the key", () => {
    load("a");
    settings("{ broken");
    expect(load("b").status).toBe("unreadable");
  });

  it("does not touch a key file it could not read", () => {
    fs.mkdirSync(keyFile()); // reading it fails, and not with "missing"
    expect(() => load("a")).toThrow();
    expect(fs.statSync(keyFile()).isDirectory()).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(["settings.key.enc"]);
  });

  it("leaves the old key in place when the OS refuses to wrap a new one", () => {
    load("a");
    const old = fs.readFileSync(keyFile());
    const refuse = { ...profile("b"), encrypt: () => { throw new Error("no keychain"); } };
    expect(() => loadSettingsKey({ configDir: dir, ...refuse })).toThrow("no keychain");
    expect(fs.readFileSync(keyFile())).toEqual(old);
  });
});
