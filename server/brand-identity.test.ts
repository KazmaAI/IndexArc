import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The app is called KazVault, but these names are how an existing IndexArc
// vault is found and opened. Changing one loses access to data on upgrade:
// see "KazVault name" in docs/ARCHITECTURE.md before touching this file.
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const pkg = JSON.parse(read("package.json"));

describe("internal names that outlive the rebrand", () => {
  it("keeps the package name: Electron's profile folder (and the key that unwraps saved API keys) follows it", () => {
    expect(pkg.name).toBe("indexarc");
    expect(pkg.productName).toBeUndefined();
    expect(read("electron-main.cjs")).not.toMatch(/app\.setName\(|setPath\(\s*["']userData["']/);
  });

  it("keeps the app id, so Windows upgrades in place", () => {
    expect(pkg.build.appId).toBe("com.indexarc.vault");
    expect(pkg.build.productName).toBe("KazVault");
  });

  it("keeps the installer in the existing folder", () => {
    const nsh = read("build/installer.nsh");
    expect(nsh).toContain('!define APP_FILENAME "IndexArc"');
    expect(nsh).toContain('ReadRegStr $R0 HKCU "Software\\IndexArc" "InstallLocation"');
    expect(nsh).toContain('StrCpy $R0 "$R0\\.IndexArc"');
  });

  it("keeps the encryption labels and file formats", () => {
    const store = read("server/store.ts");
    expect(store).toContain("indexarc:v2:${table}:${id}");
    expect(store).toContain('"indexarc:v2:prevkey"');
    expect(store).toContain('"indexarc:rowsum:v1"');
    expect(store).toContain('"indexarc-emergency"');
    expect(read("server/crypto.ts")).toContain("indexarc:file:v1:${role}");
    expect(read("server/cli.ts")).toContain('"indexarc:cli-token:v1"');
    expect(read("server/recovery.ts")).toContain('"indexarc:recovery:v1"');
    expect(read("server/recovery.ts")).toContain('"indexarc:recovery:vault-key:v1"');
    expect(read("server/porting.ts")).toContain('"indexarc:export:v1"');
    expect(read("server/porting.ts")).toContain('"indexarc-export"');
  });

  it("keeps the page origin, so saved interface settings survive", () => {
    expect(read("electron-main.cjs")).toContain('"indexarc://app/"');
  });

  it("offers the CLI under both names", () => {
    expect(Object.keys(pkg.bin).sort()).toEqual(["indexarc", "kazvault"]);
    const shipped = pkg.build.extraResources.flatMap((r: { filter?: string[] }) => r.filter ?? []);
    expect(shipped).toEqual(expect.arrayContaining(["indexarc.exe", "kazvault", "kazvault.cmd"]));
  });
});
