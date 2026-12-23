import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { VaultStore } from "./store.js";
import { ensurePortableLayout } from "./paths.js";

// A key supplied by the environment is usable but never copied to disk.
describe("environment API keys stay out of settings.json", () => {
  let tmpDir: string;
  let paths: ReturnType<typeof ensurePortableLayout>;
  let store: VaultStore;
  const prev = { emergency: process.env.INDEXARC_EMERGENCY_DIR, openai: process.env.OPENAI_API_KEY, gemini: process.env.GEMINI_API_KEY };
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-envkeys-"));
    paths = ensurePortableLayout(tmpDir);
    process.env.INDEXARC_EMERGENCY_DIR = path.join(tmpDir, "emergency-shared");
    process.env.OPENAI_API_KEY = "sk-from-environment-only";
    delete process.env.GEMINI_API_KEY;
    store = new VaultStore(paths);
  });

  afterEach(() => {
    restore("INDEXARC_EMERGENCY_DIR", prev.emergency);
    restore("OPENAI_API_KEY", prev.openai);
    restore("GEMINI_API_KEY", prev.gemini);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("serves the env key in memory and does not persist it on an unrelated save", () => {
    expect(store.getSettings().openai_api_key).toBe("sk-from-environment-only");
    store.saveSettings({});
    store.saveSettings({ ollama_base_url: "http://127.0.0.1:11434" });
    expect(fs.readFileSync(paths.settingsFile, "utf-8")).not.toContain("sk-from-environment-only");
    expect(store.getSettings().openai_api_key).toBe("sk-from-environment-only");
  });

  it("still persists a key the user saves, and keeps it on later saves", () => {
    store.saveSettings({ openai_api_key: "sk-typed-by-user" });
    store.saveSettings({ ollama_base_url: "http://127.0.0.1:11434" });
    expect(store.getSettings().openai_api_key).toBe("sk-typed-by-user");
    const fresh = new VaultStore(paths);
    expect(fresh.getSettings().openai_api_key).toBe("sk-typed-by-user");
  });
});
