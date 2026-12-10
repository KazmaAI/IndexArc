import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { builtinModules } from "module";

// Audit 9.4: shipped NON-bundled files run from node_modules in the package,
// so every bare package they require must be a runtime dependency — a
// devDependency-only package vanishes from a production-only install and
// the packaged app dies at startup. (dist/server.cjs is esbuild-bundled and
// exempt; it is not scanned.)
const ROOT = path.resolve(__dirname, "..");

function shippedFiles(): string[] {
  const out = [
    path.join(ROOT, "electron-main.cjs"),
    path.join(ROOT, "preload.cjs"),
    path.join(ROOT, "bin", "indexarc.mjs"),
  ];
  const sharedDir = path.join(ROOT, "shared");
  for (const e of fs.readdirSync(sharedDir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    if (!/\.(cjs|mjs|js)$/.test(e.name)) continue;
    if (e.name.includes(".test.")) continue;
    out.push(path.join(sharedDir, e.name));
  }
  return out.filter((f) => fs.existsSync(f));
}

function barePackages(file: string): Set<string> {
  const src = fs.readFileSync(file, "utf8");
  const pkgs = new Set<string>();
  const patterns = [
    /\brequire\(\s*["']([^"']+)["']\s*\)/g,
    /\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of src.matchAll(re)) {
      const spec = m[1];
      if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) continue;
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(spec)) continue; // scheme-like (indexarc:// ...)
      const parts = spec.split("/");
      pkgs.add(spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
    }
  }
  return pkgs;
}

describe("dependency classification (audit 9.4)", () => {
  it("every bare import of shipped non-bundled files resolves from dependencies", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const runtime = new Set<string>(Object.keys(pkg.dependencies || {}));
    const builtins = new Set(builtinModules.flatMap((b) => [b, b.replace(/^node:/, "")]));
    const problems: string[] = [];
    for (const file of shippedFiles()) {
      for (const mod of barePackages(file)) {
        if (mod === "electron") continue; // provided by the Electron runtime
        if (builtins.has(mod)) continue;
        if (!runtime.has(mod)) {
          problems.push(`${path.relative(ROOT, file)} requires "${mod}" (not in dependencies)`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
