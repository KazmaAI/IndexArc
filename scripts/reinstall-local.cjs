// One-off: deterministic silent reinstall of the locally built Setup over
// the user's live install, then data-survival verification. Same mechanism
// as scripts/test-installer-preservation.cjs (execFileSync, no shell).
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

// Absolute System32 path: never let PATH pick reg.exe (Sonar S4036).
const REG_EXE = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");

const dir = path.join(__dirname, "..", "dist-desktop");
const setup = fs
  .readdirSync(dir)
  .filter((f) => /^KazVault-Setup-.*\.exe$/.test(f))
  .sort()
  .pop();
if (!setup) throw new Error("no Setup exe found");
const setupPath = path.join(dir, setup);

function installLocation() {
  try {
    const out = execFileSync(REG_EXE, ["query", "HKCU\\Software\\IndexArc", "/v", "InstallLocation"], { encoding: "utf8" });
    const m = out.match(/REG_SZ\s+(\S.*|)$/m);
    if (m) return m[1].trim();
  } catch {}
  return path.join(os.homedir(), ".IndexArc");
}

const before = installLocation();
const vaultRaw = JSON.parse(fs.readFileSync(path.join(before, "data", "vault.json"), "utf8"));
const vaultBefore = {
  encrypted: !!vaultRaw.encrypted,
  kdf: vaultRaw.kdf ? vaultRaw.kdf.algo : null,
  entries: Array.isArray(vaultRaw.entries) ? vaultRaw.entries.length : null,
};
// v2 vaults keep records in data/vault.db; its bytes must survive unchanged.
const dbHash = (dir) => {
  const f = path.join(dir, "data", "vault.db");
  return fs.existsSync(f) ? require("crypto").createHash("sha256").update(fs.readFileSync(f)).digest("hex") : null;
};
const dbBefore = dbHash(before);
// Every file in the user's folders, not only the vault: an update once deleted
// emergency/ while the vault check passed.
const userFiles = (root) => {
  const out = new Map();
  for (const top of ["data", "config", "logs", "backups", "emergency"]) {
    const base = path.join(root, top);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const f = path.join(entry.parentPath, entry.name);
      out.set(path.relative(root, f), require("crypto").createHash("sha256").update(fs.readFileSync(f)).digest("hex"));
    }
  }
  return out;
};
const filesBefore = userFiles(before);
console.log("before:", JSON.stringify(vaultBefore), "| vault.db =", dbBefore ? dbBefore.slice(0, 12) : "none", "| dir =", before);

console.log("silent install:", setupPath);
execFileSync(setupPath, ["/S"], { stdio: "ignore", timeout: 240000 });
console.log("install completed");

const after = installLocation();
const vaultPath = path.join(after, "data", "vault.json");
if (!fs.existsSync(vaultPath)) throw new Error("DATA LOST — vault.json missing after reinstall");
const vaultAfterRaw = JSON.parse(fs.readFileSync(vaultPath, "utf8"));
const vaultAfter = {
  encrypted: !!vaultAfterRaw.encrypted,
  kdf: vaultAfterRaw.kdf ? vaultAfterRaw.kdf.algo : null,
  entries: Array.isArray(vaultAfterRaw.entries) ? vaultAfterRaw.entries.length : null,
};
console.log("after:", JSON.stringify(vaultAfter), "| exe mtime =", fs.statSync(path.join(after, "KazVault.exe")).mtime.toISOString());
if (vaultAfter.encrypted !== vaultBefore.encrypted) throw new Error("encryption state changed by reinstall!");
if (vaultBefore.entries !== null && vaultAfter.entries !== vaultBefore.entries) throw new Error("entry count changed!");
if (dbBefore && dbHash(after) !== dbBefore) throw new Error("DATA CHANGED — data/vault.db differs after reinstall");
const filesAfter = userFiles(after);
const lost = [...filesBefore].filter(([f, hash]) => filesAfter.get(f) !== hash).map(([f]) => f);
if (lost.length) throw new Error(`DATA CHANGED — ${lost.length} file(s) missing or different: ${lost.join(", ")}`);
console.log(`${filesBefore.size} user files identical`);
console.log("PASS ✅ reinstall preserved the vault (encrypted=" + vaultAfter.encrypted + ", kdf=" + vaultAfter.kdf + ", entries=" + vaultAfter.entries + ")");
