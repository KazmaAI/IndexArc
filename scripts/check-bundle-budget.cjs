// @ts-check
// Audit 9.1 bundle budget: the entry chunk (whatever dist/index.html loads
// first) must stay under a gzip ceiling, and every individual JS asset must
// stay under a looser ceiling. Baselines measured after the lazy-surface
// split (2026-12-10); raise only with a recorded reason.
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const DIST = path.join(__dirname, "..", "dist");
// Measured after the lazy-surface split: entry 96,169 gzip; largest asset
// DocumentApp 553,925 gzip. Budgets ≈ measured + headroom, not aspirations.
const ENTRY_BUDGET_GZIP = Number(process.env.INDEXARC_BUNDLE_ENTRY_BUDGET_GZIP || 150_000);
const ASSET_BUDGET_GZIP = Number(process.env.INDEXARC_BUNDLE_ASSET_BUDGET_GZIP || 650_000);

/** @param {string} file */
function gzipSize(file) {
  return zlib.gzipSync(fs.readFileSync(file)).length;
}

function main() {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
  const entryMatch = html.match(/assets\/[^"']+\.js/);
  if (!entryMatch) {
    console.error("[bundle-budget] no entry script found in dist/index.html");
    process.exit(1);
  }
  const entryRel = entryMatch[0];
  const entryGzip = gzipSize(path.join(DIST, entryRel));
  let failed = false;
  console.log(`[bundle-budget] entry ${entryRel}: ${entryGzip} gzip bytes (budget ${ENTRY_BUDGET_GZIP})`);
  if (entryGzip > ENTRY_BUDGET_GZIP) {
    console.error("[bundle-budget] FAIL: entry chunk exceeds gzip budget — something heavy became eager. Lazy-load it or raise the budget with a recorded reason.");
    failed = true;
  }
  const assetsDir = path.join(DIST, "assets");
  for (const f of fs.readdirSync(assetsDir).filter((x) => x.endsWith(".js"))) {
    const gz = gzipSize(path.join(assetsDir, f));
    console.log(`[bundle-budget] asset ${f}: ${gz} gzip bytes (budget ${ASSET_BUDGET_GZIP})`);
    if (gz > ASSET_BUDGET_GZIP) {
      console.error(`[bundle-budget] FAIL: ${f} exceeds per-asset gzip budget`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log("[bundle-budget] OK");
}

main();
