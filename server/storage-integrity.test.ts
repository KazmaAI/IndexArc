import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { VaultStore } from "./store.js";
import { ensurePortableLayout } from "./paths.js";
import { RecordDb } from "./db/recordDb.js";
import { closeAllRecordDbs } from "./db/recordDb.js";

// Audit Phase 6.1: an attacker with write access to data/ but no password
// must not be able to inject plaintext rows/files that the encrypted vault
// then serves (and re-seals) as legitimate.
describe("storage integrity — plaintext substitution refusal", () => {
  let tmpDir: string;
  let paths: ReturnType<typeof ensurePortableLayout>;
  const prevEmergency = process.env.INDEXARC_EMERGENCY_DIR;
  const PASSWORD = "correct horse battery staple";

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-storage-integrity-"));
    paths = ensurePortableLayout(tmpDir);
    process.env.INDEXARC_EMERGENCY_DIR = path.join(tmpDir, "emergency-shared");
  });

  afterEach(() => {
    closeAllRecordDbs();
    if (prevEmergency === undefined) delete process.env.INDEXARC_EMERGENCY_DIR;
    else process.env.INDEXARC_EMERGENCY_DIR = prevEmergency;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const entry = (value: string) => ({
    value,
    type: "api key",
    name: "legit",
    raw_fragment: "",
    labels: [] as string[],
    type_aliases: [] as string[],
    status: "saved" as const,
    family: "secret" as const,
  });

  it("refuses a tag-less plaintext row injected into an encrypted vault.db", async () => {
    const store = new VaultStore(paths);
    await store.setupPassword(PASSWORD);
    store.createEntry(entry("sk-legit"));
    store.lock();
    expect(store.isLocked()).toBe(true);

    // Attacker with disk write only: insert a plaintext row (no iv/tag).
    const db = new RecordDb(paths.vaultDbFile);
    try {
      const evil = {
        id: "evil-1",
        value: "sk-injected",
        type: "api key",
        name: "injected",
        raw_fragment: "",
        labels: [],
        type_aliases: [],
        status: "saved",
        family: "secret",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.replaceAll("entries", [
        ...db.all("entries"),
        { id: "evil-1", entry_id: "evil-1", iv: null, tag: null, body: Buffer.from(JSON.stringify(evil), "utf8") } as any,
      ]);
    } finally {
      db.close();
    }

    const reopened = new VaultStore(paths);
    expect(await reopened.unlock(PASSWORD)).toBe(true);
    const values = reopened.listEntries().map((e) => e.value);
    expect(values).toContain("sk-legit");
    expect(values).not.toContain("sk-injected");
  });

  it("refuses a plaintext protected JSON file under an encrypted vault", async () => {
    const store = new VaultStore(paths);
    store.saveScratchpad([{ id: "t1", title: "Note", content: "<p>original</p>" } as any]);
    await store.setupPassword(PASSWORD);
    store.lock();

    // Attacker replaces the encrypted scratchpad envelope with plaintext.
    fs.writeFileSync(
      paths.scratchpadFile,
      JSON.stringify({ version: 2, tabs: [{ id: "t1", title: "Note", content: "<p>attacker</p>" }] }),
      "utf8"
    );

    const reopened = new VaultStore(paths);
    expect(await reopened.unlock(PASSWORD)).toBe(true);
    const tabs = reopened.getScratchpad();
    const t1 = tabs.find((t) => t.id === "t1");
    expect(t1?.content || "").not.toContain("attacker");
  });

  it("legitimate encrypted and unencrypted vaults still open", async () => {
    const plain = new VaultStore(paths);
    plain.createEntry(entry("sk-plain"));
    const plainAgain = new VaultStore(paths);
    expect(plainAgain.listEntries().map((e) => e.value)).toContain("sk-plain");

    const store = new VaultStore(paths);
    await store.setupPassword(PASSWORD);
    store.lock();
    expect(await store.unlock(PASSWORD)).toBe(true);
    expect(store.listEntries().map((e) => e.value)).toContain("sk-plain");
  });
});
