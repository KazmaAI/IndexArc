// @ts-check
// Which files the document window may read and write.
//
// The renderer names a path in every docs-read / docs-write call. Without
// this list the only checks were "not inside the vault" and an extension
// allow-list, so a page that reached the bridge could read any .env or .json
// on disk and write a script anywhere. A path is granted only by something
// the user did outside the renderer: a native file dialog, a command-line
// argument (double-click / "Open with"), or a native confirmation.
//
// Grants persist (so "Recent files" keeps working across restarts) through
// the caller's encrypt/decrypt pair; without one they live in memory only,
// because the list is metadata about the user's disk.
"use strict";

const fs = require("fs");
const path = require("path");

const MAX_GRANTS = 300;

/** @param {string} p */
function normalize(p) {
  const abs = path.resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

/**
 * @param {{
 *   file?: string | null,
 *   encrypt?: ((text: string) => string | null) | null,
 *   decrypt?: ((encoded: string) => string | null) | null,
 *   max?: number,
 * }} [options]
 */
function createDocGrants(options = {}) {
  const max = options.max || MAX_GRANTS;
  /** Insertion order is recency: the oldest grant is dropped first. @type {Set<string>} */
  const granted = new Set();
  let loaded = false;

  const load = () => {
    if (loaded) return;
    loaded = true;
    if (!options.file || !options.decrypt) return;
    try {
      const plain = options.decrypt(fs.readFileSync(options.file, "utf8"));
      const list = plain ? JSON.parse(plain) : [];
      if (Array.isArray(list)) {
        for (const p of list.slice(-max)) if (typeof p === "string" && p && !p.includes("\0")) granted.add(normalize(p));
      }
    } catch {
      /* no list yet, or one this user/machine cannot open: start empty */
    }
  };

  const save = () => {
    if (!options.file || !options.encrypt) return;
    try {
      const encoded = options.encrypt(JSON.stringify([...granted]));
      if (!encoded) return;
      fs.mkdirSync(path.dirname(options.file), { recursive: true });
      const tmp = `${options.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, encoded, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, options.file);
    } catch {
      /* persistence is best-effort; the grant still holds for this run */
    }
  };

  return {
    /** @param {unknown} p */
    has(p) {
      if (typeof p !== "string" || !p.trim() || p.includes("\0")) return false;
      load();
      return granted.has(normalize(p));
    },
    /** @param {unknown} paths one path or a list */
    grant(paths) {
      load();
      let changed = false;
      for (const p of Array.isArray(paths) ? paths : [paths]) {
        if (typeof p !== "string" || !p.trim() || p.includes("\0")) continue;
        const key = normalize(p);
        if (granted.has(key)) granted.delete(key); // refresh recency
        granted.add(key);
        changed = true;
      }
      while (granted.size > max) granted.delete(/** @type {string} */ (granted.values().next().value));
      if (changed) save();
    },
    size() {
      load();
      return granted.size;
    },
  };
}

module.exports = { createDocGrants, MAX_GRANTS };
