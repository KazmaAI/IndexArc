// @ts-check
// The key that protects provider API keys inside settings.json. It is stored
// wrapped by the operating system (Electron safeStorage), so it only opens for
// this user on this machine, with this app profile.
//
// When it no longer opens (profile recreated, vault copied to another PC):
//  - API keys in settings.json still depend on it: keep everything as it is.
//    They work again where the key opens. Replacing it would orphan them.
//  - nothing depends on it: make a new key. Without one, the next API key the
//    user saved was written in plain text. The old file is renamed, not
//    deleted, in case an old backup needs it.
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const WRAPPED = "enc:v1:";

/**
 * Does settings.json hold a value only the old key can open? Anything that
 * cannot be read counts as yes.
 * @param {string} settingsFile
 */
function hasWrappedValues(settingsFile) {
  let text;
  try {
    text = fs.readFileSync(settingsFile, "utf8");
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT";
  }
  try {
    const settings = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (!settings || typeof settings !== "object") return true;
    return Object.values(settings).some((v) => typeof v === "string" && v.startsWith(WRAPPED));
  } catch {
    return true;
  }
}

/**
 * @param {{
 *   configDir: string,
 *   encrypt: (text: string) => Buffer,
 *   decrypt: (blob: Buffer) => string,
 *   now?: () => number,
 * }} options
 * @returns {{ key: string | null, status: "opened" | "created" | "replaced" | "unreadable" }}
 */
function loadSettingsKey({ configDir, encrypt, decrypt, now = Date.now }) {
  const keyFile = path.join(configDir, "settings.key.enc");
  /** @type {Buffer | null} */
  let stored = null;
  try {
    stored = fs.readFileSync(keyFile);
  } catch (e) {
    // Only a missing file means "no key yet". A locked or unreachable file may
    // hold a good key: stop here and leave it alone.
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT") throw e;
  }
  if (stored) {
    try {
      const candidate = decrypt(stored);
      if (candidate && Buffer.from(candidate, "base64").length === 32) return { key: candidate, status: "opened" };
    } catch {}
    if (hasWrappedValues(path.join(configDir, "settings.json"))) return { key: null, status: "unreadable" };
  }
  // Wrap first: if the OS refuses, the old file is still in place.
  const key = crypto.randomBytes(32).toString("base64");
  const blob = encrypt(key);
  fs.mkdirSync(configDir, { recursive: true });
  if (stored) fs.renameSync(keyFile, path.join(configDir, `settings.key.unreadable-${now()}.enc`));
  // "wx": never write over a key file that appeared in the meantime.
  fs.writeFileSync(keyFile, blob, { flag: "wx" });
  return { key, status: stored ? "replaced" : "created" };
}

module.exports = { loadSettingsKey };
