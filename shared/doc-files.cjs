// @ts-check
// Which disk paths the document window may open.
// The vault directory is never a document, even if someone passes its path.
const path = require("path");

// Plain text the editor can read and write back.
const EDITABLE = new Set([
  ".md", ".markdown", ".txt", ".text", ".log",
  ".json", ".jsonc", ".jsonl", ".ndjson", ".yaml", ".yml", ".toml",
  ".ini", ".cfg", ".conf", ".env", ".properties",
  ".xml", ".svg", ".csv", ".tsv", ".sql", ".rst",
  ".html", ".htm", ".css",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
  ".py", ".sh", ".ps1", ".bat", ".cmd",
]);

// Binary formats the Files window can display but never write back.
const READONLY = new Set([".pdf", ".docx", ".xlsx"]);

/**
 * @param {string} child
 * @param {string} parent
 */
function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * @param {string} vaultRoot portable root that holds data/, config/, logs/
 * @param {string} requested
 * @returns {{ ok: true, path: string, ext: string, editable: boolean, name: string } | { ok: false, reason: string }}
 */
function classifyDocPath(vaultRoot, requested) {
  if (typeof requested !== "string" || !requested.trim() || requested.includes("\0")) {
    return { ok: false, reason: "path" };
  }
  let abs;
  try {
    abs = path.resolve(requested);
  } catch {
    return { ok: false, reason: "path" };
  }
  const root = vaultRoot ? path.resolve(vaultRoot) : "";
  if (root && isInside(abs, root)) return { ok: false, reason: "vault" };
  const ext = path.extname(abs).toLowerCase();
  if (EDITABLE.has(ext)) return { ok: true, path: abs, ext, editable: true, name: path.basename(abs) };
  if (READONLY.has(ext)) return { ok: true, path: abs, ext, editable: false, name: path.basename(abs) };
  return { ok: false, reason: "type" };
}

/**
 * Where a document write may land, after following links. An existing file is
 * resolved itself; for a new file the PARENT directory is resolved, so a
 * junction or symlink that points into the vault cannot be used to create a
 * file there (the plain path check only saw the link's own location).
 *
 * @param {string} vaultRoot
 * @param {string} requested
 * @returns {{ ok: true, path: string, exists: boolean } | { ok: false, reason: string }}
 */
function resolveWriteTarget(vaultRoot, requested) {
  const fs = require("fs");
  const classified = classifyDocPath(vaultRoot, requested);
  if (!classified.ok) return { ok: false, reason: classified.reason };
  if (!classified.editable) return { ok: false, reason: "readonly" };
  let root = vaultRoot;
  try {
    if (vaultRoot) root = fs.realpathSync(vaultRoot);
  } catch {
    root = vaultRoot;
  }
  try {
    const exists = fs.existsSync(classified.path);
    const real = exists
      ? fs.realpathSync(classified.path)
      : path.join(fs.realpathSync(path.dirname(classified.path)), path.basename(classified.path));
    for (const base of new Set([vaultRoot, root])) {
      const again = classifyDocPath(base, real);
      if (!again.ok) return { ok: false, reason: again.reason === "type" ? "path" : again.reason };
      if (!again.editable) return { ok: false, reason: "readonly" };
    }
    return { ok: true, path: real, exists };
  } catch {
    return { ok: false, reason: "path" };
  }
}

module.exports = { classifyDocPath, isInside, resolveWriteTarget, EDITABLE, READONLY };
