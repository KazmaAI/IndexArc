import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertInsideScanRoot,
  loadSettingsKeyFile,
  normalizeCloudflareTeamDomain,
  parseHostedConfig,
  validateHostedStartup,
} from "./hosted.js";
import { FolderWatcherManager } from "./services/folderWatcher.js";
import { VaultStore } from "./store.js";
import type { WatchedFolder } from "./types.js";
import { DEFAULT_SETTINGS } from "./types.js";

const ENV_KEYS = [
  "INDEXARC_SETTINGS_KEY",
  "INDEXARC_SETTINGS_KEY_FILE",
  "INDEXARC_EMERGENCY_DIR",
  "HOSTED",
] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
let tmpDirs: string[] = [];

function tempDir(): string { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-hosted-")); tmpDirs.push(dir); return dir; }

function validHostedEnv(): NodeJS.ProcessEnv {
  return {
    HOSTED: "1",
    INDEXARC_ALLOWED_HOSTS: "vault.example.com",
    INDEXARC_PUBLIC_ORIGIN: "https://vault.example.com",
    CF_ACCESS_TEAM_DOMAIN: "myteam",
    CF_ACCESS_AUD: "access-aud",
    OWNER_EMAIL: "Owner@Example.com",
    INDEXARC_API_TOKEN: "a".repeat(64),
    INDEXARC_ALLOW_BOOTSTRAP: "0",
    INDEXARC_SETTINGS_KEY: Buffer.alloc(32, 7).toString("base64"),
  };
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  for (const dir of tmpDirs) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  tmpDirs = [];
});

describe("HOSTED=1 configuration", () => {
  it("accepts complete valid configuration + normalizes owner email + Cloudflare domains", () => {
    const config = parseHostedConfig(validHostedEnv());
    expect(config).toMatchObject({ teamDomain: "myteam.cloudflareaccess.com", ownerEmail: "owner@example.com", apiToken: "a".repeat(64) });
    expect(normalizeCloudflareTeamDomain("myteam")).toBe("myteam.cloudflareaccess.com");
    expect(normalizeCloudflareTeamDomain("myteam.cloudflareaccess.com")).toBe("myteam.cloudflareaccess.com");
    expect(normalizeCloudflareTeamDomain("https://myteam")).toBe("myteam.cloudflareaccess.com");
    expect(normalizeCloudflareTeamDomain("https://myteam.cloudflareaccess.com")).toBe("myteam.cloudflareaccess.com");
    expect(normalizeCloudflareTeamDomain("https://myteam.cloudflareaccess.com/")).toBe("myteam.cloudflareaccess.com");
    expect(normalizeCloudflareTeamDomain("https://myteam.cloudflareaccess.com")).not.toContain("https://https://");
  });

  const required = ["INDEXARC_ALLOWED_HOSTS", "INDEXARC_PUBLIC_ORIGIN", "CF_ACCESS_TEAM_DOMAIN", "CF_ACCESS_AUD", "OWNER_EMAIL", "INDEXARC_API_TOKEN"] as const;
  for (const name of required) {
    it(`fails closed when ${name} is missing`, () => {
      const env = validHostedEnv(); delete env[name]; expect(() => parseHostedConfig(env)).toThrow(name);
    });
  }

  it("rejects malformed origin, hosts, token, email, bootstrap, and team domain", () => {
    for (const origin of ["http://vault.example.com", "https://vault.example.com/", "https://vault.example.com/path", "https://vault.example.com?x", "vault.example.com", "https://user@vault.example.com"]) {
      const env = validHostedEnv(); env.INDEXARC_PUBLIC_ORIGIN = origin; expect(() => parseHostedConfig(env)).toThrow();
    }
    const hostWildcard = validHostedEnv(); hostWildcard.INDEXARC_ALLOWED_HOSTS = "*"; expect(() => parseHostedConfig(hostWildcard)).toThrow();
    const hostMissingOrigin = validHostedEnv(); hostMissingOrigin.INDEXARC_ALLOWED_HOSTS = "other.example.com"; expect(() => parseHostedConfig(hostMissingOrigin)).toThrow();
    const token = validHostedEnv(); token.INDEXARC_API_TOKEN = "x".repeat(64); expect(() => parseHostedConfig(token)).toThrow();
    const shortToken = validHostedEnv(); shortToken.INDEXARC_API_TOKEN = "a".repeat(63); expect(() => parseHostedConfig(shortToken)).toThrow();
    const email = validHostedEnv(); email.OWNER_EMAIL = "not-an-email"; expect(() => parseHostedConfig(email)).toThrow();
    const bootstrap = validHostedEnv(); bootstrap.INDEXARC_ALLOW_BOOTSTRAP = "1"; expect(() => parseHostedConfig(bootstrap)).toThrow();
    expect(() => normalizeCloudflareTeamDomain("http://myteam")).toThrow();
    expect(() => normalizeCloudflareTeamDomain("https://https://myteam")).toThrow();
    expect(() => normalizeCloudflareTeamDomain("myteam/path")).toThrow();
  });

  it("returns null when HOSTED is not enabled", () => {
    expect(validateHostedStartup({ isEncryptionEnabled: () => false }, { ...validHostedEnv(), HOSTED: "0" })).toBeNull();
  });
});

describe("hosted settings key requirement", () => {
  it("fails closed without a valid settings key, from either env or file source", () => {
    const missing = validHostedEnv();
    delete missing.INDEXARC_SETTINGS_KEY;
    expect(() => validateHostedStartup({ isEncryptionEnabled: () => true }, missing)).toThrow(/SETTINGS_KEY/);

    const malformed = validHostedEnv();
    malformed.INDEXARC_SETTINGS_KEY = "not-base64-32-bytes!!!";
    expect(() => validateHostedStartup({ isEncryptionEnabled: () => true }, malformed)).toThrow(/SETTINGS_KEY/);

    const shortKey = validHostedEnv();
    shortKey.INDEXARC_SETTINGS_KEY = Buffer.alloc(16).toString("base64");
    expect(() => validateHostedStartup({ isEncryptionEnabled: () => true }, shortKey)).toThrow(/SETTINGS_KEY/);

    // File source is honored when env is absent.
    const dir = tempDir();
    const file = path.join(dir, "settings-key");
    fs.writeFileSync(file, Buffer.alloc(32, 9).toString("base64") + "\n");
    const fromFile = validHostedEnv();
    delete fromFile.INDEXARC_SETTINGS_KEY;
    fromFile.INDEXARC_SETTINGS_KEY_FILE = file;
    expect(() => validateHostedStartup({ isEncryptionEnabled: () => true }, fromFile)).not.toThrow();
    expect(fromFile.INDEXARC_SETTINGS_KEY).toBe(Buffer.alloc(32, 9).toString("base64"));
  });
});

describe("encrypted vault requirement", () => {
  it("accepts encrypted + rejects unencrypted vault in HOSTED=1", () => {
    const env = validHostedEnv();
    expect(() => validateHostedStartup({ isEncryptionEnabled: () => true }, env)).not.toThrow();
    expect(() => validateHostedStartup({ isEncryptionEnabled: () => false }, env)).toThrow(/encrypted/i);
  });
});

describe("settings key file", () => {
  it("reads base64-encoded 32-byte key + rejects invalid contents + unreadable file", () => {
    const dir = tempDir(); const file = path.join(dir, "settings-key"); const key = crypto.randomBytes(32).toString("base64"); fs.writeFileSync(file, key + "\n");
    const env: NodeJS.ProcessEnv = { INDEXARC_SETTINGS_KEY_FILE: file }; loadSettingsKeyFile(env); expect(env.INDEXARC_SETTINGS_KEY).toBe(key);
    const invalid = path.join(dir, "invalid"); fs.writeFileSync(invalid, "not base64!"); expect(() => loadSettingsKeyFile({ INDEXARC_SETTINGS_KEY_FILE: invalid })).toThrow();
    const short = path.join(dir, "short"); fs.writeFileSync(short, Buffer.alloc(16).toString("base64")); expect(() => loadSettingsKeyFile({ INDEXARC_SETTINGS_KEY_FILE: short })).toThrow();
    expect(() => loadSettingsKeyFile({ INDEXARC_SETTINGS_KEY_FILE: path.join(dir, "missing") })).toThrow();
  });

  it("retains INDEXARC_SETTINGS_KEY compatibility", () => {
    const key = crypto.randomBytes(32).toString("base64"); const env = { INDEXARC_SETTINGS_KEY: key, INDEXARC_SETTINGS_KEY_FILE: "/definitely/missing" }; loadSettingsKeyFile(env); expect(env.INDEXARC_SETTINGS_KEY).toBe(key);
  });
});

describe("hosted emergency snapshots", () => {
  it("keeps INDEXARC_EMERGENCY_DIR inside INDEXARC_ROOT + never adds machine-wide copies", () => {
    const root = tempDir(); const emergency = path.join(root, "emergency"); const backupEmergency = path.join(root, "backups", "emergency");
    const store = Object.create(VaultStore.prototype) as VaultStore; (store as any).paths = { root, backupsDir: path.join(root, "backups") };
    process.env.HOSTED = "1"; process.env.INDEXARC_EMERGENCY_DIR = emergency;
    const dirs = (store as any).emergencyDirs() as string[];
    expect(dirs).toEqual([backupEmergency, emergency]); expect(dirs).not.toContain(path.join(os.homedir(), "IndexArc", "emergency")); expect(dirs).not.toContain(path.join(os.homedir(), ".IndexArc", "emergency"));
    process.env.INDEXARC_EMERGENCY_DIR = path.join(root, "..", "outside-emergency"); expect(() => (store as any).emergencyDirs()).toThrow();
    process.env.INDEXARC_EMERGENCY_DIR = ""; expect((store as any).emergencyDirs()).toEqual([backupEmergency]);
  });
});

describe("hosted scan root + watching", () => {
  it("allows real directories inside INDEXARC_SCAN_ROOT + rejects traversal + symlink escape", () => {
    const root = tempDir(); const inside = path.join(root, "inside"); const outside = tempDir(); fs.mkdirSync(inside); const scanRoot = fs.realpathSync(root);
    expect(assertInsideScanRoot(inside, scanRoot)).toBe(fs.realpathSync(inside));
    expect(assertInsideScanRoot(scanRoot, scanRoot)).toBe(scanRoot);
    expect(() => assertInsideScanRoot(path.join(root, "..", path.basename(outside)), scanRoot)).toThrow();
    expect(() => assertInsideScanRoot(outside, scanRoot)).toThrow();
    expect(() => assertInsideScanRoot(path.join(root, "missing"), scanRoot)).toThrow();
    const link = path.join(root, "escape-link");
    fs.symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
    expect(() => assertInsideScanRoot(link, scanRoot)).toThrow();
    expect(() => assertInsideScanRoot(inside, scanRoot)).not.toThrow();
  });

  it("FolderWatcherManager refuses outside + symlinked watch roots in HOSTED=1", () => {
    const root = tempDir(); const inside = path.join(root, "inside"); const outside = tempDir(); fs.mkdirSync(inside); const link = path.join(root, "link"); fs.symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
    process.env.HOSTED = "1"; process.env.INDEXARC_SCAN_ROOT = root;
    const watchers = new FolderWatcherManager(null as any, () => DEFAULT_SETTINGS);
    const folder = { id: "watch", path: outside, watching: true } as WatchedFolder;
    expect(watchers.start(folder, "session")).toBe(false);
    expect(watchers.start({ ...folder, id: "watch-link", path: link }, "session")).toBe(false);
    expect(watchers.start({ ...folder, id: "watch-inside", path: inside }, "session")).toBe(true);
    watchers.stopAll();
  });
});
