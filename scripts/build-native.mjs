// Build the vault-core Node-API addon from Rust source (crates/vault-core)
// and place it at native/vault-core.node. The prebuilt binary is no longer
// tracked in git; every build (local or CI) compiles it from source instead.
// Requirements: Cargo on PATH (https://rustup.rs). On Windows, rusqlite's
// bundled SQLite also needs a C compiler (Visual Studio Build Tools).
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const crateDir = path.join(root, "crates", "vault-core");
const manifest = path.join(crateDir, "Cargo.toml");

const artifactName =
  process.platform === "win32"
    ? "vault_core.dll"
    : process.platform === "darwin"
      ? "libvault_core.dylib"
      : "libvault_core.so";

const targetDir =
  process.env.CARGO_TARGET_DIR || path.join(crateDir, "target");
const artifact = path.join(targetDir, "release", artifactName);
const dest = path.join(root, "native", "vault-core.node");

try {
  execFileSync("cargo", ["build", "--release", "--locked", "--manifest-path", manifest], {
    cwd: root,
    stdio: "inherit",
  });
} catch {
  console.error(
    "[build:native] cargo failed. Install Rust via https://rustup.rs " +
      "(on Windows also install Visual Studio Build Tools for the C compiler).",
  );
  process.exit(1);
}

if (!fs.existsSync(artifact)) {
  console.error(`[build:native] expected artifact missing: ${artifact}`);
  process.exit(1);
}

fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(artifact, dest);
console.log(`[build:native] ${artifact} -> ${dest}`);
