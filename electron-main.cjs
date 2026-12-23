// @ts-check
const { app, BrowserWindow, Menu, MenuItem, dialog, ipcMain, Tray, nativeImage, shell, clipboard, ClipboardItem, safeStorage, globalShortcut, protocol } = require("electron");
protocol.registerSchemesAsPrivileged([
  { scheme: "indexarc", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const { spawn } = require("child_process");
const { childEnv } = require("./shared/child-env.cjs");
const path = require("path");
const http = require("http");
const https = require("https");
const fs = require("fs");
const crypto = require("crypto");
const os = require("os");
const { execSync, execFileSync } = require("child_process");

// Absolute System32 paths: a hijacked PATH must never decide which reg.exe,
// where.exe or powershell.exe runs (Sonar S4036).
const SYSTEM32 = path.join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "System32");
const REG_EXE = path.join(SYSTEM32, "reg.exe");
const WHERE_EXE = path.join(SYSTEM32, "where.exe");
const POWERSHELL_EXE = path.join(SYSTEM32, "WindowsPowerShell", "v1.0", "powershell.exe");

// ── Note editor spellchecker ──
// Chromium has no Arabic Hunspell dict, so the note editor keeps spellCheck
// OFF and we run our own bilingual pipeline:
//   • Primary: LanguageTool (local server or public API)
//   • Fallback: ArabicSpellEngine (SymSpell + morphology) + EnglishSpellEngine (SymSpell)
const {
  isArabicToken,
  isLatinToken,
  stripArabicDiacritics,
  checkArabicWord,
  suggestArabicWord,
  checkEnglishWord,
  suggestEnglishWord,
  findMisspelled,
  loadArabicEngine,
  loadEnglishEngine,
  loadUserDictionary,
  addCustomWord,
  initLanguageTool,
  getLanguageTool,
} = require("./shared/spellcheck.cjs");

/** @type {ReturnType<typeof loadArabicEngine>} */
let arSpell = null; // ArabicSpellEngine
/** @type {ReturnType<typeof loadEnglishEngine>} */
let enSpell = null; // EnglishSpellEngine (SymSpell)
let ltService = null; // LanguageTool

function getUserDictPath() {
  try {
    return path.join(getPortableRoot(), "config", "user_dict.txt");
  } catch {
    return null;
  }
}

function loadEnglishDict() {
  try {
    const dir = path.join(getResourcePath(), "dictionaries", "en");
    const dicPath = path.join(dir, "en.dic");
    if (!fs.existsSync(dicPath)) {
      console.log(`[spellcheck] en.spell: dictionary file not found at ${dicPath}`);
      console.log("[spellcheck] en.spell: falling back to LanguageTool for English spelling");
    }
    const enEngine = loadEnglishEngine(dir);
    if (enEngine && enEngine.loaded) {
      console.log(`[spellcheck] en (SymSpell) dictionary loaded (${enEngine.wordCount} words)`);
      return enEngine;
    }
    console.log("[spellcheck] en.spell: engine loaded but not ready, using LanguageTool fallback");
    return null;
  } catch (e) {
    console.log(`[spellcheck] en dictionary load failed: ${e instanceof Error && e.message ? e.message : e}`);
    console.log("[spellcheck] en.spell: falling back to LanguageTool for English spelling");
    return null;
  }
}

function loadSpellcheckers() {
  const arDir = path.join(getResourcePath(), "dictionaries", "ar");
  const arDicPath = path.join(arDir, "ar.dic");
  if (!fs.existsSync(arDicPath)) {
    console.log(`[spellcheck] ar.spell: dictionary file not found at ${arDicPath}`);
  }
  arSpell = loadArabicEngine(arDir);
  if (arSpell && arSpell.loaded) {
    console.log(`[spellcheck] ar engine ready (${arSpell.wordCount} words)`);
  } else if (arSpell) {
    console.log("[spellcheck] ar engine loaded but dictionary not ready");
  } else {
    console.log("[spellcheck] ar engine failed to load");
  }
  enSpell = loadEnglishDict();

  const userDictPath = getUserDictPath();
  if (userDictPath && fs.existsSync(userDictPath)) {
    loadUserDictionary(userDictPath, arSpell, enSpell);
  }
  const ignoredDictPath = userDictPath ? path.join(path.dirname(userDictPath), "ignored_words.txt") : null;
  if (ignoredDictPath && fs.existsSync(ignoredDictPath)) {
    loadUserDictionary(ignoredDictPath, arSpell, enSpell);
  }

  initLanguageTool().then(() => {
    const lt = getLanguageTool();
    console.log(`[spellcheck] LanguageTool mode: ${lt.getMode()}`);
  }).catch((e) => {
    console.log(`[spellcheck] LanguageTool init failed: ${e && e.message ? e.message : e}`);
  });
}

/** @param {string} word */
function isArabicWord(word) {
  return isArabicToken(word);
}

/** @param {string} word */
function isLatinWord(word) {
  return isLatinToken(word);
}

/**
 * @param {string} tag
 * @param {any} e anything that was thrown or rejected (not necessarily an Error)
 */
function logCrash(tag, e) {
  try {
    const f = path.join(os.tmpdir(), "indexarc-crash.log");
    // Rotate at 1 MiB so a crash loop can never grow the file unbounded in
    // shared temp; keep exactly one previous generation.
    try {
      if (fs.existsSync(f) && fs.statSync(f).size > 1024 * 1024) {
        const old = f + ".1";
        try {
          fs.unlinkSync(old);
        } catch {}
        fs.renameSync(f, old);
      }
    } catch {}
    fs.appendFileSync(
      f,
      `[${new Date().toISOString()}] [${tag}] ${e && e.stack ? e.stack : e}\n`
    );
  } catch {}
}
process.on("uncaughtException", (e) => logCrash("uncaughtException", e));
process.on("unhandledRejection", (e) => logCrash("unhandledRejection", e));

// The vault server runs in an Electron utilityProcess (R3.1): Argon2, file
// parsing and regex work can no longer freeze the window, and a crash there
// does not take the shell down. Its secrets are handed over in the child's
// env only — never this process's env, which Ollama/LanguageTool inherit.
/** @type {import("electron").UtilityProcess | null} */
let serverProcess = null;
let backendPort = 0; // reported by the server once it is listening
let backendReady = false;
let captureShortcutReady = false;
/** @type {Map<number, { resolve: (value: any) => void, timer: NodeJS.Timeout }>} */
const httpWaiters = new Map();
let httpSeq = 0;
const apiToken = crypto.randomBytes(32).toString("hex");
/** @type {string | null} */
let settingsKey = null;
let ollamaProcess = null;
/** @typedef {import("electron").BrowserWindow} Win */
// Callbacks registered on the window only run while it exists; they read
// `mainWindow` as a non-null `Win` (a cast, no runtime check).
/** @type {Win | null} */
let mainWindow = null;
/** @type {Win | null} */
let docWindow = null;
/** @type {string[]} */
let pendingDocPaths = [];
let docAllowClose = false;
/** @type {import("electron").Tray | null} */
let tray = null;
let isQuiting = false;
const PORT = Number(process.env.PORT) || 3000;

// SINGLE INSTANCE: launching the exe again while the app is tray-hidden used
// to start a SECOND full instance with its own server on the next port — its
// window loaded STALE server state while the tray instance still held newer
// unsaved edits in memory, so notes looked wiped until the hidden instance
// saved. A second launch now just restores + focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const files = extractDocArgs(argv || []);
    if (files.length) openDocWindow(files);
    else showWindow();
  });
}

// Render in SOFTWARE. Three independent GPU-compositing failures on consumer
// drivers (constant coil whine; scroll drift; blank unpainted regions where
// the accessibility tree showed every element but the window painted only a
// fragment). Layer tweaks and animation caps were insufficient. A secrets
// vault must render correctly on every machine — correctness beats
// compositing performance, and software raster also eliminates the
// canvas-driven GPU load entirely.
app.disableHardwareAcceleration();

/**
 * Where vault data lives (data/, config/, logs/).
 * - Packaged: folder next to the .exe (USB portable) — starts EMPTY
 * - Dev Electron: isolated `.desktop-sandbox/` so we NEVER use your real project vault
 * - Override: INDEXARC_ROOT env
 *
 * IMPORTANT: user secrets must never be baked into the installer/package.
 */
const REG_KEY = "HKCU\\Software\\IndexArc";
const REG_VALUE = "Root";

// A stable, writable marker location that survives reinstalls/updates.
// (AppData is never touched by the installer, unlike the install folder.)
function getMarkerPath() {
  const base = process.env.APPDATA || app.getPath("userData");
  return path.join(base, "IndexArc", "vault-root.json");
}

// Find a candidate root that already contains a real vault (so we never
// orphan user data when the exe moves to a new folder on update).
/**
 * @param {Array<string | null | undefined>} candidates
 * @returns {string | null}
 */
function findExistingVaultRoot(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    try {
      // A vault is either encrypted entries (vault.json) or scratchpad notes —
      // scratchpad-only users never create vault.json, and ignoring their data
      // made the portable root flap between folders.
      for (const f of ["vault.json", "scratchpad.json"]) {
        const v = path.join(c, "data", f);
        if (fs.existsSync(v) && fs.statSync(v).size > 0) return c;
      }
    } catch {}
  }
  return null;
}

/** @param {string} root */
function savePortableRoot(root) {
  try {
    // Persist to registry (preferred) and a marker file (fallback).
    // execFileSync with an argument array: no shell, so a root path can
    // never break quoting and inject shell syntax.
    execFileSync(REG_EXE, ["add", REG_KEY, "/v", REG_VALUE, "/t", "REG_SZ", "/d", root, "/f"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {}
  try {
    const m = getMarkerPath();
    fs.mkdirSync(path.dirname(m), { recursive: true });
    fs.writeFileSync(m, JSON.stringify({ root, savedAt: new Date().toISOString() }));
  } catch {}
}

/**
 * @param {string} key
 * @param {string} value
 * @returns {string}
 */
function regQuery(key, value) {
  try {
    return execFileSync(REG_EXE, ["query", key, "/v", value], {
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function loadPortableRoot() {
  // A persisted root is only trustworthy if it still holds data — an empty
  // (or dev-artifact) folder must never hijack the portable root.
  const out = regQuery(REG_KEY, REG_VALUE);
  const m = out.match(/REG_SZ\s+(\S.*|)$/m);
  if (m) {
    const r = m[1].trim();
    if (r && fs.existsSync(r) && findExistingVaultRoot([r])) return r;
  }
  try {
    const m = getMarkerPath();
    if (fs.existsSync(m)) {
      const parsed = JSON.parse(fs.readFileSync(m, "utf8"));
      if (parsed && parsed.root && fs.existsSync(parsed.root) && findExistingVaultRoot([parsed.root])) {
        return parsed.root;
      }
    }
  } catch {}
  return null;
}

/** @param {string} dir */
function isWritableDir(dir) {
  try {
    const probe = path.join(dir, ".indexarc-write-test");
    fs.writeFileSync(probe, "");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

// PORTABLE-FIRST root resolution.
// The whole point of this app is a self-contained folder you can copy or run
// from a USB stick. So the folder next to the executable ALWAYS wins when it
// already holds data (or can hold it). The registry/AppData marker is only a
// SECONDARY safety net for the installed build, used when the exe folder can't
// be the home (e.g. installed into Program Files under a read-only location).
/**
 * A startup failure the user must see: say so, then exit. Quitting silently
 * (or staying alive headless) looked like the app simply refusing to open.
 * @param {string} message
 * @param {any} error
 */
function fatalStartup(message, error) {
  logCrash("startup", error);
  try {
    dialog.showErrorBox(
      "IndexArc — could not start",
      `${message}\n\nYour data on disk is untouched. Details: ${path.join(os.tmpdir(), "indexarc-crash.log")}`
    );
  } catch {}
  app.exit(1);
}

/** @type {string | null} */
let portableRootCache = null;

// Resolved once per run. Each resolution in a packaged build spawns reg.exe
// and rewrites the marker file, and this is called on every document read,
// write and context menu.
function getPortableRoot() {
  if (portableRootCache === null) portableRootCache = resolvePortableRoot();
  return portableRootCache;
}

function resolvePortableRoot() {
  // 1) Explicit override always wins (dev, tests, power users). It applies
  //    to this launch only: it is NOT saved to the registry/marker, or one
  //    test or dev run would silently repoint the installed app at a
  //    scratch folder on its next start.
  if (process.env.INDEXARC_ROOT) {
    return path.resolve(process.env.INDEXARC_ROOT);
  }
  // 2) Dev Electron: isolated sandbox so we NEVER touch the real project vault.
  if (!app.isPackaged) {
    return path.join(process.cwd(), ".desktop-sandbox");
  }

  const exeDir = path.dirname(process.execPath);

  // The "portable" target is a self-extractor: it unpacks the real app into a
  // TEMP dir (which its launcher RMDir /r's when the app exits) and sets
  // PORTABLE_EXECUTABLE_DIR to the folder the user actually keeps the .exe
  // in. The temp dir must NEVER become the vault root — data written there
  // is destroyed on every exit.
  const portableExeDir = process.env.PORTABLE_EXECUTABLE_DIR
    ? path.resolve(process.env.PORTABLE_EXECUTABLE_DIR)
    : null;

  // 3) PORTABLE: if the real exe folder already has a vault, it is the home.
  //    Period. (exeDir is still honored for unpacked/dir builds.)
  const localHome = findExistingVaultRoot([portableExeDir, exeDir]);
  if (localHome) {
    savePortableRoot(localHome);
    return localHome;
  }

  // 4) No data next to the exe yet. Before creating a fresh one, look for an
  //    existing vault anywhere we might have left it, so an update/reinstall or
  //    a moved exe never orphans the user's data. Portable-preferred order.
  let prevInstall = null;
  {
    const out = regQuery("HKCU\\Software\\IndexArc", "InstallLocation");
    const m = out.match(/REG_SZ\s+(\S.*|)$/m);
    if (m) prevInstall = m[1].trim();
  }
  const existing = findExistingVaultRoot([
    portableExeDir,
    loadPortableRoot(),
    prevInstall,
    app.getPath("userData"),
    path.join(os.homedir(), ".IndexArc"),
    path.dirname(getMarkerPath()),
  ]);
  if (existing) {
    savePortableRoot(existing);
    return existing;
  }

  // 5) Genuine first run: prefer the portable location (the folder holding
  //    the .exe — NOT the self-extractor's temp dir) if it is writable;
  //    otherwise fall back to a user-writable AppData folder.
  const home = portableExeDir || exeDir;
  const chosen = isWritableDir(home) ? home : app.getPath("userData");
  savePortableRoot(chosen);
  return chosen;
}

function getResourcePath() {
  if (!app.isPackaged) {
    return process.cwd();
  }
  const appUnpacked = path.join(process.resourcesPath, "app.asar.unpacked");
  const appAsar = path.join(process.resourcesPath, "app.asar");
  const appDir = path.join(process.resourcesPath, "app");

  if (fs.existsSync(appUnpacked)) return appUnpacked;
  if (fs.existsSync(appDir)) return appDir;
  if (fs.existsSync(appAsar)) return appAsar;
  return process.resourcesPath;
}

function getTrayIcon() {
  const candidates = [
    path.join(process.cwd(), "assets", "icon.png"),
    path.join(process.cwd(), "public", "Logo1.png"),
    path.join(getResourcePath(), "assets", "icon.png"),
    path.join(getResourcePath(), "public", "Logo1.png"),
    path.join(getResourcePath(), "dist", "Logo1.png"),
  ];
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return nativeImage.createFromPath(p);
    } catch {}
  }
  return nativeImage.createFromDataURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAOklEQVR4nO3TMQEAAAgEoNP+nmZHwAYW0EudCRAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAg8Bv0AgfXC/0W0QAAAABJRU5ErkJggg=="
  );
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  try {
    tray = new Tray(getTrayIcon());
  } catch (e) {
    logCrash("tray", e);
    return;
  }
  tray.setToolTip("IndexArc Vault");
  const contextMenu = Menu.buildFromTemplate([
    { label: "Open IndexArc", click: () => showWindow() },
    { type: "separator" },
    {
      label: "Exit",
      click: () => {
        // isQuiting is set by the quit flush once it has finished. Setting
        // it here made a server crash during the flush look intentional.
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
  tray.on("click", () => showWindow());
}

function findOllamaPath() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Ollama", "ollama.exe"),
    path.join(process.env.PROGRAMFILES || "", "Ollama", "ollama.exe"),
    path.join(process.env["PROGRAMFILES(X86)"] || "", "Ollama", "ollama.exe"),
    "ollama.exe",
  ];
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {}
  }
  try {
    const found = execFileSync(WHERE_EXE, ["ollama"], { encoding: "utf-8", windowsHide: true })
      .trim()
      .split("\n")[0];
    if (found && fs.existsSync(found)) return found;
  } catch {}
  return null;
}

/**
 * @param {string} url
 * @param {string} dest
 * @param {number} [maxBytes]
 * @returns {Promise<void>}
 */
function downloadFile(url, dest, maxBytes = 2 * 1024 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let hops = 0;
    /** @param {string} u */
    const request = (u) => {
      // https.get throws synchronously for a non-https URL; inside a response
      // callback that left this promise pending forever. Check first, and
      // bound the redirect chain.
      let next;
      try {
        next = new URL(u, url);
      } catch {
        reject(new Error("Download failed: bad redirect"));
        return;
      }
      if (next.protocol !== "https:") {
        reject(new Error("Download failed: redirect left https"));
        return;
      }
      if (++hops > 6) {
        reject(new Error("Download failed: too many redirects"));
        return;
      }
      https
        .get(next.href, (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            return request(res.headers.location);
          }
          if (!res.statusCode || res.statusCode !== 200) {
            reject(new Error("Download failed: " + res.statusCode));
            return;
          }
          const declared = Number(res.headers["content-length"] || 0);
          if (declared && declared > maxBytes) {
            reject(new Error(`Download too large (${declared} bytes > cap ${maxBytes})`));
            res.destroy();
            return;
          }
          let received = 0;
          res.on("data", (chunk) => {
            received += chunk.length;
            if (received > maxBytes) {
              reject(new Error(`Download exceeded size cap (${maxBytes} bytes)`));
              res.destroy();
              file.destroy();
            }
          });
          const file = fs.createWriteStream(dest);
          res.pipe(file);
          file.on("finish", () => file.close(() => resolve(undefined)));
          file.on("error", (e) => {
            res.destroy();
            reject(e);
          });
          res.on("error", reject);
        })
        .on("error", reject);
    };
    request(url);
  });
}

// Verify the downloaded installer's Authenticode signature BEFORE executing
// it: status must be Valid and the signer must be Ollama. Executing
// unverifiable code downloaded over the network is the one path in this app
// that turns a network attacker into code execution — it stays gated.
/**
 * @param {string} file
 * @param {string} expectedOrg
 * @returns {boolean}
 */
function verifyAuthenticode(file, expectedOrg) {
  const safePath = file.replace(/'/g, "''");
  // Report status + subject as JSON and decide here: the old
  // `-notlike '*Ollama*'` accepted ANY valid cert whose subject merely
  // contained the word (e.g. "CN=Not Ollama Ltd").
  const script =
    `$sig = Get-AuthenticodeSignature -FilePath '${safePath}'; ` +
    `@{ status = [string]$sig.Status; subject = [string]$sig.SignerCertificate.Subject } | ConvertTo-Json -Compress`;
  try {
    const out = execFileSync(
      POWERSHELL_EXE,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }
    );
    const { status, subject } = JSON.parse(out);
    return status === "Valid" && signerMatches(subject, expectedOrg);
  } catch {
    return false;
  }
}

/**
 * CN and O of an X.500 subject must both be exactly `org` (an optional Inc./LLC suffix allowed).
 * @param {unknown} subject
 * @param {string} org
 * @returns {boolean}
 */
function signerMatches(subject, org) {
  if (typeof subject !== "string") return false;
  /** @type {Record<string, string>} */
  const rdn = {};
  for (const part of subject.match(/(?:[^,"]|"[^"]*")+/g) || []) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    rdn[part.slice(0, i).trim().toUpperCase()] = part.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
  /** @param {unknown} v */
  const ok = (v) => typeof v === "string" && new RegExp(`^${org}(,? (Inc[.]?|LLC))?$`, "i").test(v);
  return ok(rdn.CN) && ok(rdn.O);
}

async function installOllama() {
  const url = "https://ollama.com/download/OllamaSetup.exe";
  const tmp = path.join(os.tmpdir(), `ollama-setup-${Date.now()}.exe`);
  try {
    await downloadFile(url, tmp);
    if (!verifyAuthenticode(tmp, "Ollama")) {
      return {
        ok: false,
        error: "Downloaded Ollama installer failed signature verification — execution blocked. Download manually from https://ollama.com/download",
      };
    }
    await new Promise((resolve, reject) => {
      const inst = spawn(tmp, ["/S"], { stdio: "ignore", windowsHide: true, env: childEnv() });
      inst.on("exit", (code) => resolve(code));
      inst.on("error", reject);
    });
    await new Promise((r) => setTimeout(r, 1500));
    const p = findOllamaPath();
    return { ok: !!p, path: p };
  } catch (e) {
    return { ok: false, error: (e instanceof Error && e.message) || String(e) };
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

// Every IPC message checks WHO is calling: only the main window's top frame,
// showing our own local server, may reach the bridge (get-api-token hands out
// the vault pairing token). A subframe or any other webContents is refused.
// The logic lives in shared/ipc-trust.cjs (unit-tested).
const ipcTrust = require("./shared/ipc-trust.cjs");
/** @param {string} url */
function isAppUrl(url) {
  // backendPort is 0 unless the server really reported a TCP listener. The
  // desktop server does not listen, so a fallback to the default port here
  // would trust whatever else happens to serve http://localhost:<PORT>.
  return ipcTrust.isAppUrl(url, backendPort);
}

/** @param {import("electron").IpcMainInvokeEvent | import("electron").IpcMainEvent} e */
function isTrustedSender(e) {
  /** @type {{ isDestroyed(): boolean, webContents: any }[]} */
  const windows = [];
  if (mainWindow) windows.push(mainWindow);
  if (docWindow) windows.push(docWindow);
  return ipcTrust.isTrustedSender(e, windows, backendPort);
}

// Defaults for EVERY webContents, including any created later: no <webview>
// may attach (the tag is off, this is the backstop), no window may open, and
// nothing but the app may be navigated to. The main window then installs its
// own handlers on top (external links open in the OS browser).
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (e) => {
    console.log("[security] Blocked a <webview> from attaching");
    e.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
});

/**
 * @param {string} channel
 * @param {(e: import("electron").IpcMainInvokeEvent, ...args: unknown[]) => unknown} fn
 */
function handleTrusted(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!isTrustedSender(e)) {
      console.log(`[security] Refused IPC "${channel}" from an untrusted sender`);
      return null;
    }
    return fn(e, ...args);
  });
}

handleTrusted("check-ollama-installed", async () => {
  return !!findOllamaPath();
});

handleTrusted("start-ollama", async () => {
  try {
    const res = await fetch("http://127.0.0.1:11434/api/tags", {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) return true;
  } catch {}
  const p = findOllamaPath();
  if (!p) return false;
  try {
    spawnOllamaServe(p);
    return true;
  } catch {
    return false;
  }
});

handleTrusted("install-ollama", async () => {
  return await installOllama();
});

/**
 * The one way a link leaves the app: web and mail links only, no embedded
 * credentials, bounded length, and the OS gets the parsed URL, never the raw
 * string. Used by the open-external IPC and by window.open / target=_blank.
 * @param {unknown} url
 * @returns {Promise<boolean>}
 */
async function safeOpenExternal(url) {
  try {
    if (typeof url !== "string" || url.length > 2048) return false;
    const parsed = new URL(url);
    const allowedSchemes = ["http:", "https:", "mailto:"];
    if (!allowedSchemes.includes(parsed.protocol)) return false;
    if (parsed.username || parsed.password) return false;
    await shell.openExternal(parsed.href);
    return true;
  } catch {
    return false;
  }
}

handleTrusted("open-external", (_e, url) => safeOpenExternal(url));

// The shell mints the pairing token and hands it to the server process
// (server/auth.ts). The renderer fetches it once through this bridge and
// presents it as the X-IndexArc-Token header on every /api call — a plain
// web page can never obtain it, which is what blocks rebinding/CSRF.
handleTrusted("get-api-token", () => apiToken);

// Copy via the OS clipboard in the MAIN process. navigator.clipboard in a
// packaged Electron window rejects silently on focus changes (the click
// itself can unfocus the document), which made every Copy button lie about
// succeeding. The text is never logged.
// Secrets (clearAfterMs > 0) are wiped from the OS clipboard after the delay
// — but only if the clipboard still holds exactly what we put there, so a
// newer copy by the user is never clobbered.
/** @type {NodeJS.Timeout | null} */
let clipboardClearTimer = null;
/** The secret a pending timed clear is waiting to remove, if any. */
let clipboardPendingText = "";

/** On quit the timer dies with the app: clear a still-pending secret now. */
async function clearPendingClipboard() {
  if (!clipboardClearTimer) return;
  clearTimeout(clipboardClearTimer);
  clipboardClearTimer = null;
  const text = clipboardPendingText;
  clipboardPendingText = "";
  try {
    const current = await Promise.resolve(clipboard.readText());
    if (current === text) clipboard.clear();
  } catch {}
}

handleTrusted("copy-text", async (_e, text, clearAfterMs, html) => {
  if (typeof text !== "string" || text.length === 0 || text.length > 1024 * 1024) return false;
  try {
    // Electron 44: writeText/readText return Promises. Awaiting (via
    // Promise.resolve, so a sync API also works) makes a failed write report
    // false and lets the timed clear compare real text.
    if (typeof html === "string" && html.length > 0 && html.length < 2 * 1024 * 1024) {
      await clipboard.write([new ClipboardItem({ "text/plain": text, "text/html": html })]);
    } else {
      await Promise.resolve(clipboard.writeText(text));
    }
    if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
    clipboardClearTimer = null;
    clipboardPendingText = "";
    const delay = Number(clearAfterMs);
    if (Number.isFinite(delay) && delay > 0) {
      clipboardPendingText = text;
      clipboardClearTimer = setTimeout(() => {
        clipboardClearTimer = null;
        clipboardPendingText = "";
        // Clear only if the clipboard still holds what we put there.
        Promise.resolve(clipboard.readText())
          .then((current) => {
            if (current === text) clipboard.clear();
          })
          .catch(() => {});
      }, Math.min(delay, 10 * 60_000));
    }
    return true;
  } catch {
    return false;
  }
});

// Auto-update from GitHub Releases (R2.3): checks run only on request from
// the renderer; install only on signed builds (see shared/updater.cjs).
require("./shared/updater.cjs").registerUpdater({
  app,
  handleTrusted,
  send: (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  },
  // Notes and open documents reach the disk before the installer starts.
  beforeInstall: () => requestRendererFlush(3000).then(() => requestDocsFlush(3000)),
});

// Check a batch of words (English and/or Arabic, mixed-language notes are
// the whole point) and return the ones that are misspelled.
handleTrusted("spellcheck-words", async (_e, words) => {
  return await findMisspelled(words, arSpell, enSpell);
});

handleTrusted("spellcheck-suggest", async (_e, word) => {
  if (typeof word !== "string" || !word.trim()) return [];
  const w = word.trim();
  if (isArabicToken(w)) {
    return await suggestArabicWord(w, arSpell, 8);
  }
  return await suggestEnglishWord(w, enSpell, 6);
});

handleTrusted("add-custom-word", async (_e, word) => {
  if (typeof word === "string" && word.trim()) {
    addCustomWord(word.trim(), getUserDictPath(), arSpell, enSpell);
  }
  return true;
});

/**
 * Start `ollama serve` without any console window, now or later.
 *
 * On Windows it must NOT be detached: a detached process has no console, so
 * every helper Ollama starts afterwards (ollama.exe runner, llama-server.exe,
 * one per model load, e.g. on each save that computes search vectors) gets a
 * new visible console that flashes up and closes. Not detached plus
 * windowsHide gives it a hidden console its helpers share. The cost: Node ties
 * a non-detached child to the app, so an Ollama that IndexArc started stops
 * when IndexArc quits (an Ollama the user started is used and left alone).
 * @param {string} exe
 */
function spawnOllamaServe(exe) {
  const win = process.platform === "win32";
  ollamaProcess = spawn(exe, ["serve"], { detached: !win, stdio: "ignore", windowsHide: true, env: childEnv() });
  ollamaProcess.on("error", (e) => console.log("Ollama start failed:", e.message));
  ollamaProcess.unref();
}

async function startOllamaIfNeeded() {
  try {
    const res = await fetch("http://127.0.0.1:11434/api/tags", {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) {
      console.log("Ollama is already running.");
      return;
    }
  } catch {}

  console.log("Ollama is not running. Attempting to start…");
  const ollamaPaths = [
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Ollama", "ollama.exe"),
    path.join(process.env.PROGRAMFILES || "", "Ollama", "ollama.exe"),
    path.join(process.env["PROGRAMFILES(X86)"] || "", "Ollama", "ollama.exe"),
    "ollama.exe",
  ];

  let ollamaPath = null;
  for (const p of ollamaPaths) {
    try {
      if (p && fs.existsSync(p)) {
        ollamaPath = p;
        break;
      }
    } catch {}
  }
  if (!ollamaPath) {
    try {
      ollamaPath = execFileSync(WHERE_EXE, ["ollama"], { encoding: "utf-8", windowsHide: true })
        .trim()
        .split("\n")[0];
    } catch {}
  }
  if (!ollamaPath) {
    console.log("Ollama not found — local AI optional.");
    return;
  }

  spawnOllamaServe(ollamaPath);

  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const res = await fetch("http://127.0.0.1:11434/api/tags", {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        console.log("Ollama started.");
        return;
      }
    } catch {}
  }
}

function getAppIcon() {
  const res = getResourcePath();
  const candidates = [
    path.join(process.cwd(), "assets", "icon.png"),
    path.join(res, "assets", "icon.png"),
    path.join(res, "public", "Logo1.png"),
    path.join(res, "dist", "Logo1.png"),
    path.join(process.cwd(), "public", "Logo1.png"),
  ];
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return nativeImage.createFromPath(p);
    } catch {}
  }
  return getTrayIcon();
}

// OS-keychain-bound key for encrypting API keys inside settings.json
// (DPAPI on Windows, Keychain on macOS, libsecret on Linux). The key never
// exists in plaintext on disk — only safeStorage can unwrap it, so the
// settings file is unreadable off this user profile. Absent support (or a
// dev run), the server falls back to plaintext with a log warning.
/** @param {string} root */
function initSettingsSecretsKey(root) {
  try {
    if (!app.isPackaged) return; // dev sandbox: exercise the fallback path
    const { safeStorage } = require("electron");
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) return;
    const keyFile = path.join(root, "config", "settings.key.enc");
    let key = null;
    if (fs.existsSync(keyFile)) {
      try {
        const candidate = safeStorage.decryptString(fs.readFileSync(keyFile));
        if (candidate && Buffer.from(candidate, "base64").length === 32) key = candidate;
      } catch {}
      if (!key) {
        // The key file exists but this OS user/machine can't open it (portable
        // copy moved to another PC, profile reset). NEVER overwrite it: that
        // would orphan every wrapped API key in settings.json for good. Run
        // without a wrap key instead — the store keeps the unreadable blobs
        // untouched, and they work again on the original machine.
        logCrash("settings-key", new Error("settings.key.enc is not decryptable on this machine — API keys unavailable here; file left intact"));
        return;
      }
    }
    if (!key) {
      key = crypto.randomBytes(32).toString("base64");
      fs.mkdirSync(path.join(root, "config"), { recursive: true });
      fs.writeFileSync(keyFile, safeStorage.encryptString(key));
    }
    settingsKey = key;
  } catch (e) {
    logCrash("settings-key", e);
  }
}

function startBackendServer() {
  const portableRoot = getPortableRoot();
  initSettingsSecretsKey(portableRoot);

  const candidateServerPaths = [
    path.join(process.resourcesPath, "app.asar.unpacked", "dist", "server.cjs"),
    path.join(process.resourcesPath, "app", "dist", "server.cjs"),
    path.join(process.resourcesPath, "app.asar", "dist", "server.cjs"),
    path.join(__dirname, "dist", "server.cjs"),
    path.join(getResourcePath(), "dist", "server.cjs"),
  ];

  let serverPath = candidateServerPaths.find((p) => fs.existsSync(p)) || candidateServerPaths[0];
  let distDir = path.dirname(serverPath);

  // Fail LOUDLY instead of booting to a blank window: a package without the
  // backend bundle (dist/server.cjs) can never serve the UI.
  if (!fs.existsSync(serverPath)) {
    const msg =
      "The backend server bundle is missing from this installation:\n\n" +
      serverPath +
      "\n\nThe application cannot start. The package was built incompletely — rebuild with: npm run desktop:win";
    console.error("[embedded-server] " + msg);
    try {
      dialog.showErrorBox("IndexArc — build incomplete", msg);
    } catch {}
    app.exit(1);
    return;
  }

  // dist/ is unpacked (outside asar integrity), so verify it against the
  // manifest packed inside app.asar before require()-ing any of it. Dev runs
  // (unpackaged) rebuild dist/ freely and skip this.
  if (app.isPackaged) {
    const { verifyDist, MANIFEST_NAME } = require("./shared/verify-dist.cjs");
    const check = verifyDist(distDir, path.join(__dirname, MANIFEST_NAME));
    if (!check.ok) {
      const msg =
        "The application files failed their integrity check (" +
        check.reason +
        "):\n\n" +
        check.problems.slice(0, 10).join("\n") +
        "\n\nThe installation is incomplete or has been modified. Reinstall IndexArc from a trusted download.";
      console.error("[embedded-server] " + msg);
      try {
        dialog.showErrorBox("IndexArc — build incomplete", msg);
      } catch {}
      app.exit(1);
      return;
    }
    console.log(`[embedded-server] dist integrity OK (${check.checked} files)`);
  }

  // Ensure portable folders exist next to exe / project
  for (const sub of ["data", "config", "logs", "tmp"]) {
    const d = path.join(portableRoot, sub);
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }

  process.env.INDEXARC_ROOT = portableRoot;
  console.log(`Portable root: ${portableRoot}`);
  console.log(`Starting vault server: ${serverPath}`);
  backendLaunch = { serverPath, distDir, portableRoot };
  spawnBackend(PORT);
}

/** @type {{ serverPath: string, distDir: string, portableRoot: string } | null} */
let backendLaunch = null;
let backendStopping = false;
/** @type {number[]} */
const backendCrashes = [];

/**
 * @param {string} method
 * @param {string} url
 * @param {Record<string, string>} headers
 * @param {Buffer} body
 */
function callBackend(method, url, headers, body) {
  return new Promise((resolve, reject) => {
    if (!serverProcess) {
      reject(new Error("vault server is not running"));
      return;
    }
    const id = ++httpSeq;
    const timer = setTimeout(() => {
      httpWaiters.delete(id);
      reject(new Error(`vault bridge timed out for ${method} ${url}`));
    }, 60_000);
    httpWaiters.set(id, { resolve, timer });
    serverProcess.postMessage({
      type: "http",
      id,
      method,
      url,
      headers,
      body: body.length ? body.toString("base64") : "",
    });
  });
}

let protocolInstalled = false;
function installAppProtocol() {
  if (protocolInstalled) return;
  protocolInstalled = true;
  protocol.handle("indexarc", async (request) => {
    const url = new URL(request.url);
    /** @type {Record<string, string>} */
    const headers = {};
    request.headers.forEach((value, key) => { headers[key] = value; });
    const raw = Buffer.from(await request.arrayBuffer());
    try {
      const result = await callBackend(request.method, `${url.pathname}${url.search}`, headers, raw);
      const bytes = Buffer.from(String(result.body || ""), "base64");
      const out = new Headers();
      for (const [key, value] of Object.entries(result.headers || {})) {
        if (key === "transfer-encoding" || key === "content-length") continue;
        if (Array.isArray(value)) value.forEach((item) => out.append(key, String(item)));
        else if (value != null) out.set(key, String(value));
      }
      return new Response(bytes, { status: Number(result.status) || 200, headers: out });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return new Response(JSON.stringify({ error: message }), {
        status: 502,
        headers: { "content-type": "application/json" },
      });
    }
  });
}

/**
 * @param {import("electron").BrowserWindow} window
 * @param {boolean} docs
 */
async function verifyAndLoad(window, docs) {
  if (window.isDestroyed()) return;
  try {
    const result = await callBackend("GET", "/api/ping", { accept: "application/json" }, Buffer.alloc(0));
    const body = JSON.parse(Buffer.from(String(result.body || ""), "base64").toString("utf8"));
    if (body.server_id !== expectedServerId()) {
      dialog.showErrorBox(
        "IndexArc — server verification failed",
        "The vault server could not be verified. The application will close."
      );
      app.quit();
      return;
    }
  } catch (error) {
    console.error("[backend] identity check failed:", error);
    fatalStartup("The vault server did not answer, so the window could not be opened.", error);
    return;
  }
  const target = docs ? "indexarc://app/?surface=docs" : "indexarc://app/";
  window.loadURL(target);
  if (!docs && !app.isPackaged) window.webContents.openDevTools({ mode: "detach" });
}

/** @param {number} preferredPort */
function spawnBackend(preferredPort) {
  const { utilityProcess } = require("electron");
  // Always set by startBackendServer() before the first spawn.
  const { serverPath, distDir, portableRoot } = /** @type {NonNullable<typeof backendLaunch>} */ (backendLaunch);
  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    PORT: String(preferredPort),
    HOST: "127.0.0.1",
    NODE_ENV: "production",
    INDEXARC_ROOT: portableRoot,
    INDEXARC_DIST_DIR: distDir,
    INDEXARC_API_TOKEN: apiToken,
    INDEXARC_VERSION: app.getVersion(),
    INDEXARC_NO_LISTEN: "1",
  };
  if (settingsKey) env.INDEXARC_SETTINGS_KEY = settingsKey;
  else delete env.INDEXARC_SETTINGS_KEY;

  let child;
  try {
    child = utilityProcess.fork(serverPath, [], {
      env,
      serviceName: "IndexArc Vault Server",
      stdio: "inherit",
    });
  } catch (err) {
    // A broken bundle is a broken build — fail LOUDLY instead of hanging.
    console.error("[backend] Failed to start vault server:", err);
    try {
      dialog.showErrorBox(
        "IndexArc — server failed to start",
        "The vault server could not start:\n\n" +
          (err instanceof Error && err.message ? err.message : String(err)) +
          "\n\nThe application will close. Your data on disk is untouched."
      );
    } catch {}
    app.exit(1);
    return;
  }
  serverProcess = child;

  child.on("message", (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "http-result" && httpWaiters.has(msg.id)) {
      const waiter = httpWaiters.get(msg.id);
      httpWaiters.delete(msg.id);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
      }
      return;
    }
    if (msg.type === "napi") {
      console.log(
        msg.roundTrip
          ? `[backend] vault-core napi ${msg.version} ready`
          : `[backend] vault-core napi addon was not loaded${msg.error ? `: ${msg.error}` : ""}`
      );
      return;
    }
    if (msg.type === "sse" && msg.event) {
      for (const win of [mainWindow, docWindow]) {
        if (win && !win.isDestroyed()) win.webContents.send("server-event", { event: msg.event, data: msg.data });
      }
      return;
    }
    if (msg.type === "ready") {
      backendReady = true;
      installAppProtocol();
      console.log("[backend] vault server ready without a TCP listener");
      if (!captureShortcutReady) {
        captureShortcutReady = true;
        const accelerator = process.env.INDEXARC_CAPTURE_SHORTCUT || "CommandOrControl+Alt+Shift+I";
        try {
          globalShortcut.register(accelerator, () => {
            void Promise.resolve(clipboard.readText()).then((text) => {
              if (!text.trim()) return;
              const body = Buffer.from(JSON.stringify({ text }));
              void callBackend("POST", "/api/cli/capture", {
                "content-type": "application/json",
                "x-indexarc-token": apiToken,
              }, body).catch(() => {});
            });
          });
        } catch (err) {
          console.error("[capture] shortcut failed", err);
        }
      }
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.getURL().startsWith("indexarc://")) {
        void verifyAndLoad(mainWindow, false);
      }
      return;
    }
    if (msg.type === "listening" && Number.isInteger(msg.port)) {
      const restarted = backendPort !== 0;
      backendPort = msg.port;
      console.log(`[backend] vault server listening on ${backendPort} (pid ${child.pid})`);
      if (!captureShortcutReady) {
        captureShortcutReady = true;
        const accelerator = process.env.INDEXARC_CAPTURE_SHORTCUT || "CommandOrControl+Alt+Shift+I";
        try {
          globalShortcut.register(accelerator, () => {
            void Promise.resolve(clipboard.readText()).then((text) => {
            if (!text.trim() || !backendPort) return;
            const body = JSON.stringify({ text });
            const req = http.request({
              hostname: "127.0.0.1",
              port: backendPort,
              path: "/api/cli/capture",
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(body),
                "x-indexarc-token": apiToken,
              },
            });
            req.on("error", () => {});
            req.end(body);
            });
          });
        } catch (err) {
          console.error("[capture] shortcut failed", err);
        }
      }
      // After a crash restart, reload the window from the new instance.
      if (restarted && mainWindow && !mainWindow.isDestroyed()) {
        void verifyAndLoad(mainWindow, false);
      }
    }
  });

  child.on("exit", (code) => {
    // Requests still waiting on this process will never be answered by it.
    // Fail them now instead of leaving each renderer fetch hanging for 60 s.
    for (const [id, waiter] of httpWaiters) {
      httpWaiters.delete(id);
      clearTimeout(waiter.timer);
      try {
        waiter.resolve({
          status: 503,
          headers: { "content-type": "application/json" },
          body: Buffer.from(JSON.stringify({ error: "The vault server restarted. Try again." })).toString("base64"),
        });
      } catch {}
    }
    if (serverProcess === child) serverProcess = null;
  backendReady = false;
    if (backendStopping || isQuiting) return;
    logCrash("backend-exit", new Error(`vault server exited with code ${code}`));
    // Restart a crashed server, but not in a loop: 3 crashes in a minute
    // means something is persistently wrong (corrupt file, broken build).
    const now = Date.now();
    backendCrashes.push(now);
    while (backendCrashes.length && now - backendCrashes[0] > 60_000) backendCrashes.shift();
    if (backendCrashes.length > 3) {
      try {
        dialog.showErrorBox(
          "IndexArc — vault server stopped",
          "The vault server stopped unexpectedly several times in a row. The application will close. Your data on disk is untouched; details are in " + path.join(os.tmpdir(), "indexarc-crash.log") + "."
        );
      } catch {}
      app.exit(1);
      return;
    }
    spawnBackend(backendPort || PORT);
  });
}

// Graceful stop: the server flushes its pending emergency snapshot and stops
// its folder watchers, then exits. Killed after `timeoutMs` regardless.
/**
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
function stopBackend(timeoutMs) {
  const child = serverProcess;
  if (!child) return Promise.resolve();
  backendStopping = true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve();
    }, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.postMessage({ type: "shutdown" });
    } catch {
      clearTimeout(timer);
      try { child.kill(); } catch {}
      resolve();
    }
  });
}

// The server reports its ACTUAL bound port — it walks off the preferred port
// when something already squats it, so the shell must never assume 3000.
/**
 * @param {import("electron").BrowserWindow} window
 * @param {number} [attempts]
 */
function waitForServerPort(window, attempts = 0) {
  if (backendReady) {
    void verifyAndLoad(window, false);
    return;
  }
  if (attempts > 300) {
    console.error("Backend never reported its listening port.");
    fatalStartup("The vault server did not start in time.", new Error("backend never became ready"));
    return;
  }
  setTimeout(() => waitForServerPort(window, attempts + 1), 100);
}

function expectedServerId() {
  return crypto.createHash("sha256").update(apiToken).digest("hex").slice(0, 16);
}

/**
 * @param {string} url
 * @param {import("electron").BrowserWindow} window
 * @param {number} [attempts]
 */
function pollServerAndLoad(url, window, attempts = 0) {
  if (attempts > 120) {
    console.error("Server failed to start.");
    app.quit();
    return;
  }
  http
    .get(`${url}/api/ping`, (res) => {
      if (res.statusCode === 200) {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          // Identity check: a bare 200 proves nothing — whatever squatted
          // the port could have answered. Only load content from a server
          // that proves it holds OUR per-process token.
          let serverId = null;
          try {
            serverId = JSON.parse(body).server_id;
          } catch {}
          const expected = expectedServerId();
          if (!expected || serverId !== expected) {
            console.error(`[security] Server identity mismatch on ${url} — refusing to load window content.`);
            dialog.showErrorBox(
              "IndexArc — server verification failed",
              "The local vault server could not be verified (another application may be interfering with local ports). The application will close."
            );
            app.quit();
            return;
          }
          window.loadURL(url);
          if (!app.isPackaged) {
            window.webContents.openDevTools({ mode: "detach" });
          }
        });
      } else {
        setTimeout(() => pollServerAndLoad(url, window, attempts + 1), 400);
      }
    })
    .on("error", () => {
      setTimeout(() => pollServerAndLoad(url, window, attempts + 1), 400);
    });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 960,
    minHeight: 640,
    title: "IndexArc Vault",
    icon: getAppIcon(),
    backgroundColor: "#020617",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  Menu.setApplicationMenu(null);

  // The main window may ONLY ever display the embedded local server. Any
  // other navigation (compromised renderer, crafted link, redirect) is
  // vetoed outright — this is the last line between a web page and the
  // preload bridge.
  mainWindow.webContents.on("will-navigate", (e, url) => {
    if (!isAppUrl(url)) {
      console.log(`[security] Blocked navigation to ${url}`);
      e.preventDefault();
    }
  });

  // A secrets vault has no legitimate use for media, geolocation,
  // notifications, or any other web permission — deny everything by default.
  try {
    mainWindow.webContents.session.setPermissionRequestHandler(
      (_webContents, _permission, callback) => callback(false)
    );
    // Synchronous permission CHECKS (navigator.permissions.query, some
    // device APIs) bypass the request handler — deny those too.
    mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  } catch (_) {
    /* permission handler is best-effort */
  }

  // Open any external link (e.g. target="_blank") in the OS default browser
  // instead of spawning a new Electron window. Same parsed-URL scheme
  // allowlist as the open-external IPC — no regex shortcuts.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void safeOpenExternal(url);
    return { action: "deny" };
  });

  try {
    const ses = mainWindow.webContents.session;
    // Chromium fetches Hunspell dictionaries from a Google CDN on first use
    // (Windows and Linux). This app makes no network request the user did
    // not ask for, so the download is pointed at a closed loopback port. The
    // app's own spelling engines do the checking either way.
    try {
      ses.setSpellCheckerDictionaryDownloadURL("https://127.0.0.1:9/");
    } catch {}
    const available = ses.availableSpellCheckerLanguages || [];
    // Prefer English + Arabic; fall back to whatever Chromium actually ships.
    // Note: Chromium's Hunspell spellchecker may not include Arabic on all
    // platforms, so we filter against the available list to avoid errors.
    const wanted = ["en-US", "ar"];
    const langs = wanted.filter((l) => available.includes(l));
    if (langs.length) ses.setSpellCheckerLanguages(langs);
    console.log(`[spellcheck] enabled: ${langs.join(", ") || "none"} (available: ${available.length})`);
  } catch (_) {
    /* spellchecker language setup is best-effort */
  }

  // Right-click spelling suggestions + standard edit actions
  // `win` is this window for the life of the handler: after an await the
  // module-level mainWindow may be null (closed) or a different window.
  const win = mainWindow;
  win.webContents.on("context-menu", async (_event, params) => {
    const menu = new Menu();

    // English (and other Chromium-supported languages): native suggestions.
    for (const suggestion of params.dictionarySuggestions) {
      menu.append(
        new MenuItem({
          label: suggestion,
          click: () => { if (!win.isDestroyed()) win.webContents.replaceMisspelling(suggestion); },
        })
      );
    }

    if (params.misspelledWord) {
      if (params.dictionarySuggestions.length) {
        menu.append(new MenuItem({ type: "separator" }));
      } else {
        menu.append(new MenuItem({ label: "No suggestions", enabled: false }));
        menu.append(new MenuItem({ type: "separator" }));
      }
      menu.append(
        new MenuItem({
          label: `Add "${params.misspelledWord}" to dictionary`,
          click: () => {
            try {
              if (!win.isDestroyed()) win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord);
              addCustomWord(params.misspelledWord, getUserDictPath(), arSpell, enSpell);
            } catch (_) {}
          },
        })
      );
      menu.append(new MenuItem({ type: "separator" }));
    }

    // Custom spellcheck right-click menu (Arabic and, for the note editor
    // where Chromium's native checker is disabled, English too): check the
    // word under the cursor ourselves whenever the native checker didn't
    // already flag something, so suggestions never get duplicated for
    // fields where the native English checker is active.
    if ((arSpell || enSpell) && params.isEditable && !params.misspelledWord) {
      const word = (params.selectionText || "").trim();
      const isAr = isArabicWord(word);
      const isEn = !isAr && isLatinWord(word);
      const engine = isAr ? arSpell : isEn ? enSpell : null;
      const misspelled = isAr
        ? !(await checkArabicWord(word, arSpell))
        : isEn
          ? !(await checkEnglishWord(word, enSpell))
          : false;

      if ((engine || (isAr && arSpell)) && misspelled) {
        const suggestions = isAr
          ? await suggestArabicWord(word, arSpell, 8)
          : await suggestEnglishWord(word, enSpell, 6);

        if (suggestions.length) {
          for (const s of suggestions) {
            menu.append(
              new MenuItem({
                label: s,
                click: () => { if (!win.isDestroyed()) win.webContents.replace(s); },
              })
            );
          }
        } else {
          menu.append(new MenuItem({ label: "No suggestions", enabled: false }));
        }
        menu.append(new MenuItem({ type: "separator" }));
        menu.append(
          new MenuItem({
            label: `Add "${word}" to dictionary`,
            click: () => {
              try {
                addCustomWord(word, getUserDictPath(), arSpell, enSpell);
                if (!win.isDestroyed()) win.webContents.session.addWordToSpellCheckerDictionary(word);
              } catch (_) {}
            },
          })
        );
        menu.append(
          new MenuItem({
            label: `Ignore "${word}"`,
            click: () => {
              try {
                addCustomWord(word, getUserDictPath(), arSpell, enSpell);
              } catch (_) {}
            },
          })
        );
        menu.append(new MenuItem({ type: "separator" }));
      }
    }

    const canEdit = params.isEditable;
    menu.append(new MenuItem({ label: "Cut", role: "cut", enabled: canEdit && !!params.selectionText }));
    menu.append(new MenuItem({ label: "Copy", role: "copy", enabled: !!params.selectionText }));
    menu.append(new MenuItem({ label: "Paste", role: "paste", enabled: canEdit }));
    menu.append(new MenuItem({ type: "separator" }));
    menu.append(new MenuItem({ label: "Select All", role: "selectAll" }));

    // Open where the user right-clicked, not where the cursor is now: the
    // spellcheck lookups above are async and the mouse may have moved.
    if (win.isDestroyed()) return;
    menu.popup({ window: win, x: params.x, y: params.y });
  });

  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    // Dev-only: in packaged builds renderer output must not be forwarded to
    // stdout, where redirected logs previously captured full note bodies.
    if (!app.isPackaged) {
      console.log(`[RENDERER ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  waitForServerPort(mainWindow);

  // Closing the window sends the app to the tray instead of quitting.
  // Windows shutdown / logoff — shorter deadline, the OS is not patient.
  // "session-end" is a window event (it was registered on `app`, where it
  // never fires).
  mainWindow.on("session-end", (e) => {
    quitWithFlush(e, 1500);
  });

  mainWindow.on("close", (e) => {
    if (!isQuiting) {
      e.preventDefault();
      // Close hides to the tray. With no tray (it failed to create) a hidden
      // window could never be reached again, so closing quits instead.
      if (tray) /** @type {Win} */ (mainWindow).hide();
      else app.quit();
      return;
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  createTray();
}

handleTrusted("docs-pick-save-md", async (_e, defaultName) => {
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : docWindow;
  const options = {
    title: "Export scratchpad note as Markdown",
    defaultPath: String(defaultName || "Note.md"),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  };
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return null;
  docGrants().grant(result.filePath);
  return result.filePath;
});

handleTrusted("docs-pick", async () => {
  const parent = docWindow && !docWindow.isDestroyed() ? docWindow : mainWindow;
  const result = parent
    ? await dialog.showOpenDialog(parent, {
    title: "Open a text file",
    properties: ["openFile", "multiSelections"],
    filters: [{
      name: "Text",
      extensions: ["md", "markdown", "txt", "text", "log", "json", "jsonc", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "properties", "xml", "svg", "csv", "tsv", "sql", "rst", "html", "htm", "css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "sh", "ps1", "bat", "cmd", "jsonl", "ndjson", "pdf", "docx", "xlsx"],
    }],
  })
    : await dialog.showOpenDialog({
      title: "Open a text file",
      properties: ["openFile", "multiSelections"],
    });
  if (result.canceled) return [];
  docGrants().grant(result.filePaths);
  return result.filePaths;
});

handleTrusted("select-folder", async () => {
  const result = await dialog.showOpenDialog(/** @type {Win} */ (mainWindow), {
    properties: ["openDirectory"],
    title: "Select Folder",
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

const docFiles = require("./shared/doc-files.cjs");
const fileAssoc = require("./shared/file-assoc.cjs");

// Files the document window may touch: only ones the user chose through a
// native dialog, the command line, or a native confirmation. The list is
// kept encrypted with the OS-bound key (it is metadata about the user's disk).
/** @type {ReturnType<typeof import("./shared/doc-grants.cjs").createDocGrants> | null} */
let docGrantsStore = null;
function docGrants() {
  if (!docGrantsStore) {
    let file = null;
    try { file = path.join(app.getPath("userData"), "doc-grants.bin"); } catch { file = null; }
    docGrantsStore = require("./shared/doc-grants.cjs").createDocGrants({
      file,
      encrypt: (text) => {
        try {
          return safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text).toString("base64") : null;
        } catch {
          return null;
        }
      },
      decrypt: (encoded) => {
        try {
          return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(encoded, "base64")) : null;
        } catch {
          return null;
        }
      },
    });
  }
  return docGrantsStore;
}

let docGrantPromptOpen = false;
/**
 * A path the renderer asks to read. Granted paths pass. Anything else (a
 * "recent file" remembered before grants existed) needs the user's yes in a
 * native dialog, which a page cannot click.
 * @param {string} filePath
 * @returns {Promise<boolean>}
 */
async function ensureDocGranted(filePath) {
  if (docGrants().has(filePath)) return true;
  let root = "";
  try { root = getPortableRoot(); } catch { root = ""; }
  const classified = docFiles.classifyDocPath(root, filePath);
  if (!classified.ok) return false;
  try {
    if (!fs.statSync(classified.path).isFile()) return false;
  } catch {
    return false;
  }
  if (docGrantPromptOpen) return false; // one question at a time
  docGrantPromptOpen = true;
  try {
    const parent = docWindow && !docWindow.isDestroyed() ? docWindow : mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const options = {
      type: /** @type {"question"} */ ("question"),
      buttons: ["Open", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      title: "IndexArc Files",
      message: "Open this file?",
      detail: `${classified.path}\n\nIt was not chosen in a file dialog during this version of IndexArc.`,
      noLink: true,
    };
    const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    if (result.response !== 0) return false;
    docGrants().grant(classified.path);
    return true;
  } catch {
    return false;
  } finally {
    docGrantPromptOpen = false;
  }
}

/** @param {string} root @param {string} raw */
function existingDoc(root, raw) {
  const cleaned = String(raw || "").replace(/^"+/, "").replace(/(^|[^"])"+$/g, "$1");
  const classified = docFiles.classifyDocPath(root, cleaned);
  if (!classified.ok) return "";
  try {
    return fs.existsSync(classified.path) ? classified.path : "";
  } catch {
    return "";
  }
}

/** @param {string[]} argv */
function extractDocArgs(argv) {
  let root = "";
  try { root = getPortableRoot(); } catch { root = ""; }
  const parts = (argv || []).filter((a) => typeof a === "string" && a && !a.startsWith("-"))
    // `electron electron-main.cjs`: the main script is an argument, and .cjs
    // is an editable type — it must not open as a document.
    .filter((a) => !(process.defaultApp && path.resolve(a) === __filename));
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    let found = "";
    let consumed = 1;
    for (let n = 1; n <= 8 && i + n <= parts.length; n++) {
      const hit = existingDoc(root, parts.slice(i, i + n).join(" "));
      if (hit) {
        found = hit;
        consumed = n;
      }
    }
    if (found) {
      out.push(found);
      i += consumed - 1;
    }
  }
  return out;
}

/** @param {string[]} paths */
function deliverDocPaths(paths) {
  // Only the main process calls this (command line, second instance, file
  // association): these are paths the user opened, so they are granted.
  docGrants().grant(paths);
  const fresh = paths.filter((p) => !pendingDocPaths.includes(p));
  pendingDocPaths.push(...fresh);
  if (docWindow && !docWindow.isDestroyed()) {
    const batch = pendingDocPaths.splice(0);
    try { docWindow.webContents.send("docs-open", batch); } catch {}
    if (docWindow.isMinimized()) docWindow.restore();
    docWindow.show();
    docWindow.focus();
  }
}

/** @param {string[]} paths */
function openDocWindow(paths) {
  deliverDocPaths(paths);
  if (docWindow && !docWindow.isDestroyed()) return;
  docAllowClose = false;
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    title: "IndexArc Files",
    icon: getAppIcon(),
    backgroundColor: "#020617",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  docWindow = win;
  win.on("close", (e) => {
    if (docAllowClose || isQuiting) return;
    e.preventDefault();
    try { win.webContents.send("docs-request-close"); } catch { docAllowClose = true; win.close(); }
  });
  win.on("closed", () => { docWindow = null; });
  loadDocWhenReady(win);
}

/** @param {Win} win @param {number} [attempts] */
function loadDocWhenReady(win, attempts = 0) {
  if (win.isDestroyed()) return;
  if (!backendReady) {
    if (attempts > 300) return;
    setTimeout(() => loadDocWhenReady(win, attempts + 1), 100);
    return;
  }
  void verifyAndLoad(win, true);
}

/** Cap text handed to the renderer (audit 8.2 — worker caps too; belt+braces).
 * @param {any} s @param {number} [max] */
function capDocText(s, max = 5_000_000) {
  return typeof s === "string" && s.length > max ? s.slice(0, max) : s || "";
}

function findParseWorkerPath() {
  // The dist folder the server was started from (already verified at
  // startup). An inherited INDEXARC_DIST_DIR is honoured in development
  // only: in a packaged app it would let the environment choose which
  // script the main process runs as a worker.
  const candidates = [
    backendLaunch ? path.join(backendLaunch.distDir, "parse-worker.cjs") : null,
    !app.isPackaged && process.env.INDEXARC_DIST_DIR ? path.join(process.env.INDEXARC_DIST_DIR, "parse-worker.cjs") : null,
    path.join(__dirname, "dist", "parse-worker.cjs"),
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (!p || !fs.existsSync(p)) continue;
      if (app.isPackaged) {
        // Hash it again now: this runs on every document open, long after
        // the one startup check.
        const { verifyDistFile, MANIFEST_NAME } = require("./shared/verify-dist.cjs");
        if (!verifyDistFile(path.dirname(p), path.join(__dirname, MANIFEST_NAME), "parse-worker.cjs")) {
          console.error("[integrity] parse-worker.cjs does not match the build manifest; refusing to run it.");
          return null;
        }
      }
      return p;
    } catch {}
  }
  return null;
}

/**
 * Audit 8.2: DOCX/XLSX parsing runs in the bundled parse WORKER thread,
 * never on Electron main's thread — a hostile file must not hang or crash
 * the shell, and the timeout terminates the worker mid-parse. Returns the
 * worker's result, or null when unavailable/failed/over time (caller
 * decides dev fallback vs fail-closed).
 * @param {string} kind @param {string} mode @param {string} filePath
 */
function parseDocViaUtility(kind, mode, filePath) {
  return new Promise((resolve) => {
    const workerPath = findParseWorkerPath();
    if (!workerPath) return resolve(null);
    let worker;
    try {
      const { Worker } = require("worker_threads");
      worker = new Worker(path.resolve(workerPath), {
        argv: [JSON.stringify({ kind, mode, filePath })],
      });
    } catch {
      return resolve(null);
    }
    let settled = false;
    /** @param {any} v */
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { void worker.terminate(); } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => done(null), 30_000);
    timer.unref?.();
    worker.on("message", (m) => done(m));
    worker.on("error", () => done(null));
    worker.on("exit", () => done(null));
  });
}

/** @param {string} filePath */
async function readDocFile(filePath) {
  let root = "";
  try { root = getPortableRoot(); } catch { root = ""; }
  const classified = docFiles.classifyDocPath(root, filePath);
  if (!classified.ok) return Promise.resolve({ ok: false, reason: classified.reason });
  let real = classified.path;
  try {
    if (fs.existsSync(real)) {
      real = fs.realpathSync(real);
      const again = docFiles.classifyDocPath(root, real);
      if (!again.ok) return Promise.resolve({ ok: false, reason: "vault" });
    }
  } catch {
    return Promise.resolve({ ok: false, reason: "path" });
  }
  // Size pre-check via stat BEFORE reading the file whole (audit 8.2).
  let fileSize;
  try { fileSize = fs.statSync(real).size; } catch { return Promise.resolve({ ok: false, reason: "read" }); } // NOSONAR: path is realpath'd and re-checked against the vault; opening user-chosen files is this window's purpose.
  if (!classified.editable && fileSize > 25_000_000) return { ok: false, reason: "size" };
  if (classified.editable && fileSize > 5_000_000) return Promise.resolve({ ok: false, reason: "size" });

  const base = { ok: true, path: real, name: classified.name, ext: classified.ext, editable: classified.editable };
  if (!classified.editable) {
    // Read-only formats: hand the renderer the bytes / extracted content.
    // Never accept a write for these paths.
    if (classified.ext === ".docx") {
      const via = await parseDocViaUtility(".docx", "docxHtml", real);
      if (via && via.ok) return { ...base, html: capDocText(via.html), text: capDocText(via.text) };
      if (via || app.isPackaged) return { ok: false, reason: "parse" };
      // Dev-only fallback (unpackaged, no bundle built yet).
      let buf;
      try { buf = fs.readFileSync(real); } catch { return { ok: false, reason: "read" }; } // NOSONAR: same contained, extension-allowlisted path as above.
      try {
        const mammoth = require("mammoth");
        const html = (await mammoth.convertToHtml({ buffer: buf })).value || "";
        const text = ((await mammoth.extractRawText({ buffer: buf })).value || "").trim();
        return { ...base, html: capDocText(html), text: capDocText(text) };
      } catch {
        return { ok: false, reason: "parse" };
      }
    }
    if (classified.ext === ".xlsx") {
      const via = await parseDocViaUtility(".xlsx", "text", real);
      if (via && via.ok) return { ...base, text: capDocText(via.text) };
      if (via || app.isPackaged) return { ok: false, reason: "parse" };
      let buf;
      try { buf = fs.readFileSync(real); } catch { return { ok: false, reason: "read" }; } // NOSONAR: same contained, extension-allowlisted path as above.
      try {
        const ExcelJS = require("exceljs");
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buf);
        /** @type {string[]} */
        const parts = [];
        workbook.eachSheet((sheet) => {
          parts.push(`## ${sheet.name}`);
          sheet.eachRow({ includeEmpty: false }, (row) => {
            /** @type {string[]} */
            const values = [];
            row.eachCell({ includeEmpty: true }, (cell) => values.push(String(cell.value ?? "")));
            parts.push(values.join("\t"));
          });
        });
        return { ...base, text: capDocText(parts.join("\n")) };
      } catch {
        return { ok: false, reason: "parse" };
      }
    }
    if (classified.ext !== ".pdf") return { ok: false, reason: "type" };
  }

  let buf;
  try { buf = fs.readFileSync(real); } catch { return Promise.resolve({ ok: false, reason: "read" }); } // NOSONAR: same contained, extension-allowlisted path as above.
  if (!classified.editable) {
    // PDF: renderer decodes pdf.js itself; bytes only.
    return { ...base, pdfBase64: buf.toString("base64") };
  }
  // Strip BOMs and honour UTF-16 ones. Files without a BOM are read as UTF-8.
  let text;
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) text = buf.toString("utf8", 3);
  else if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.toString("utf16le", 2);
  else if (buf[0] === 0xfe && buf[1] === 0xff && buf.length % 2 === 0) {
    const swapped = Buffer.from(buf);
    swapped.swap16();
    text = swapped.toString("utf16le", 2);
  } else text = buf.toString("utf8");
  return Promise.resolve({ ...base, text });
}

/** @param {string} filePath */
function fileBackupDir(filePath) {
  let root = "";
  try { root = getPortableRoot(); } catch { root = ""; }
  if (!root) return "";
  const hash = crypto.createHash("sha256").update(filePath).digest("hex").slice(0, 16);
  return path.join(root, "backups", "files", hash);
}

/**
 * @param {string} dir
 * @param {string} filePath
 * @returns {{ path: string, items: { id: string, file: string, createdAt: string }[] }}
 */
function loadBackupMeta(dir, filePath) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
    if (meta && meta.path === filePath && Array.isArray(meta.items)) return meta;
  } catch {}
  return { path: filePath, items: [] };
}

/**
 * Keep a short version history of the previous on-disk contents.
 * @param {string} target
 */
function backupExisting(target) {
  const dir = fileBackupDir(target);
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const meta = loadBackupMeta(dir, target);
    const id = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const file = `${id}${path.extname(target) || ".txt"}`;
    fs.copyFileSync(target, path.join(dir, file)); // NOSONAR: target is realpath'd and re-checked against the vault; backups stay under the portable root.
    meta.items.unshift({ id, file, createdAt: new Date().toISOString() });
    const removed = meta.items.splice(20);
    for (const old of removed) {
      try { fs.unlinkSync(path.join(dir, old.file)); } catch {}
    }
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
  } catch {}
}

/** @param {string} filePath @param {string} text */
function writeDocFile(filePath, text) {
  if (typeof text !== "string" || text.length > 5_000_000) return { ok: false, reason: "size" };
  let root = "";
  try { root = getPortableRoot(); } catch { root = ""; }
  // Links are followed first (for a new file, through its parent folder), so
  // neither an existing link nor a junction can lead the write into the vault.
  const resolved = docFiles.resolveWriteTarget(root, filePath);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  const target = resolved.path;
  if (resolved.exists) backupExisting(target);
  // Write to a temporary file in the same directory, then rename. A crash
  // mid-write can no longer leave the user's file truncated.
  const tmp = `${target}.indexarc-${process.pid}-${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, "utf8"); // NOSONAR: target is realpath'd and re-checked against the vault; the temp name is derived from it.
    fs.renameSync(tmp, target); // NOSONAR: same validated target (atomic replace of the user's file).
    return { ok: true };
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return { ok: false, reason: "write" };
  }
}

/** @param {string} key @param {string} value */
function regAdd(key, value) {
  return new Promise((resolve) => {
    const child = spawn(REG_EXE, ["add", key, "/ve", "/d", value, "/f"], { windowsHide: true });
    child.on("exit", (code) => resolve(code === 0));
    child.on("error", () => resolve(false));
  });
}

/** @param {string} key */
function regQueryDefault(key) {
  return new Promise((resolve) => {
    const child = spawn(REG_EXE, ["query", key, "/ve"], { windowsHide: true });
    let out = "";
    child.stdout?.on("data", (/** @type {Buffer | string} */ c) => { out += c; });
    child.on("exit", () => {
      const line = out.split(/\r?\n/).find((l) => l.includes("REG_"));
      resolve(line ? (line.split("REG_SZ").pop() || "").trim() : "");
    });
    child.on("error", () => resolve(""));
  });
}

handleTrusted("docs-read", async (_e, filePath) => {
  const target = String(filePath || "");
  if (!(await ensureDocGranted(target))) return { ok: false, reason: "denied" };
  return readDocFile(target);
});
handleTrusted("docs-write", (_e, filePath, text) => {
  const target = String(filePath || "");
  // No prompt on the write path: a file is read (and granted) before it can
  // be edited, and a new file comes from the save dialog.
  if (!docGrants().has(target)) return { ok: false, reason: "denied" };
  return writeDocFile(target, String(text ?? ""));
});
// Recent file paths are metadata about the user's disk; keep them encrypted
// with the OS-bound key instead of plaintext in the renderer's storage.
handleTrusted("text-encrypt", (_e, text) => {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.encryptString(String(text ?? "")).toString("base64");
  } catch {
    return null;
  }
});
handleTrusted("text-decrypt", (_e, encoded) => {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(Buffer.from(String(encoded || ""), "base64"));
  } catch {
    return null;
  }
});
handleTrusted("docs-take-pending", () => pendingDocPaths.splice(0));
handleTrusted("docs-open-window", () => { openDocWindow([]); });
handleTrusted("docs-backups", (_e, filePath) => {
  const target = String(filePath || "");
  if (!docGrants().has(target)) return { ok: false, items: [] };
  const dir = fileBackupDir(target);
  if (!dir) return { ok: false, items: [] };
  const meta = loadBackupMeta(dir, target);
  return {
    ok: true,
    items: meta.items.map((it) => {
      let size = 0;
      try { size = fs.statSync(path.join(dir, it.file)).size; } catch {}
      return { id: it.id, createdAt: it.createdAt, size };
    }),
  };
});
handleTrusted("docs-backup-read", (_e, filePath, id) => {
  const target = String(filePath || "");
  if (!docGrants().has(target)) return { ok: false };
  const dir = fileBackupDir(target);
  if (!dir) return { ok: false };
  const item = loadBackupMeta(dir, target).items.find((x) => x.id === String(id));
  if (!item) return { ok: false };
  try {
    return { ok: true, text: fs.readFileSync(path.join(dir, item.file), "utf8") };
  } catch {
    return { ok: false };
  }
});
handleTrusted("file-assoc", async (_e, kind, enabled) => {
  if (process.platform !== "win32") return { ok: false, reason: "platform" };
  const plan = fileAssoc.associationPlan(String(kind || ""), process.execPath);
  if (!plan) return { ok: false, reason: "type" };
  if (enabled) {
    let ok = true;
    for (const ext of plan.exts) {
      ok = (await regAdd(`HKCU\\Software\\Classes\\${ext}`, plan.id)) && ok;
    }
    const okId = await regAdd(`HKCU\\Software\\Classes\\${plan.id}`, plan.label);
    const okCmd = await regAdd(`HKCU\\Software\\Classes\\${plan.id}\\shell\\open\\command`, plan.command);
    try { await shell.openExternal("ms-settings:defaultapps"); } catch {}
    return { ok: !!(ok && okId && okCmd) };
  }
  for (const ext of plan.exts) {
    const current = await regQueryDefault(`HKCU\\Software\\Classes\\${ext}`);
    if (current === plan.id) await regAdd(`HKCU\\Software\\Classes\\${ext}`, "");
  }
  return { ok: true };
});

ipcMain.on("docs-write-sync", (e, filePath, text) => {
  if (!isTrustedSender(e)) { e.returnValue = false; return; }
  if (!docGrants().has(filePath)) { e.returnValue = false; return; }
  e.returnValue = !!writeDocFile(filePath, text).ok;
});
ipcMain.on("scratchpad-changed-from-doc", (e) => {
  if (!isTrustedSender(e)) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send("scratchpad-changed"); } catch {}
  }
});
ipcMain.on("docs-close-result", (e, proceed) => {
  if (!isTrustedSender(e) || !docWindow || docWindow.isDestroyed()) return;
  if (proceed) {
    docAllowClose = true;
    docWindow.close();
  }
});

app.on("ready", async () => {
  try {
    loadSpellcheckers();
    // Not awaited: a slow or broken Ollama used to hold the window back for
    // tens of seconds. The vault does not need it to start.
    void startOllamaIfNeeded().catch((e) => logCrash("ollama-start", e));
    startBackendServer();
    createWindow();
    const opened = extractDocArgs(process.argv);
    if (opened.length) openDocWindow(opened);
  } catch (e) {
    // Without this the process kept running with no window and no tray,
    // holding the single-instance lock: every later launch did nothing.
    fatalStartup("IndexArc could not start.", e);
  }
});

app.on("window-all-closed", () => {
  // With a tray, keep the app running when all windows are closed
  // (except on macOS where the convention is to quit).
  if (process.platform === "darwin") app.quit();
});

// ── Coordinated flush before exit ──
// The renderer owns the freshest note content (editor memory + debounce
// timers). Quitting used to destroy it mid-debounce — the last keystrokes
// died unsaved. Before the app goes down, give the renderer a short, bounded
// window to push everything to the embedded server (each POST is written
// straight to disk), then proceed with the quit.
let flushBeforeExitDone = false;
let flushInProgress = false;
/**
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
function requestRendererFlush(timeoutMs) {
  return new Promise((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try { ipcMain.removeListener("flush-complete", onFlushComplete); } catch {}
      resolve();
    };
    /** @param {import("electron").IpcMainEvent} e */
    const onFlushComplete = (e) => {
      // Full sender-frame trust (same gate as invoke IPC): a subframe in the
      // main window must not end the flush wait early and lose last keystrokes.
      if (isTrustedSender(e)) finish();
      else console.log('[security] Ignored "flush-complete" from an untrusted sender');
    };
    ipcMain.on("flush-complete", onFlushComplete);
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    try {
      mainWindow.webContents.send("flush-request");
    } catch {
      finish();
    }
  });
}

/**
 * The Files window holds unsaved edits to on-disk files in renderer memory.
 * Ask it to flush them synchronously before the process goes down; the
 * renderer answers on "docs-flush-complete" once every dirty file is written.
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
function requestDocsFlush(timeoutMs) {
  return new Promise((resolve) => {
    if (!docWindow || docWindow.isDestroyed()) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try { ipcMain.removeListener("docs-flush-complete", onDone); } catch {}
      resolve();
    };
    /** @param {import("electron").IpcMainEvent} e */
    const onDone = (e) => {
      if (isTrustedSender(e)) finish();
    };
    ipcMain.on("docs-flush-complete", onDone);
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    try {
      docWindow.webContents.send("docs-flush-request");
    } catch {
      finish();
    }
  });
}

/**
 * @param {import("electron").Event | undefined} e
 * @param {number} timeoutMs
 */
function quitWithFlush(e, timeoutMs) {
  if (flushBeforeExitDone) return; // the flush finished — let the quit proceed
  try {
    e?.preventDefault?.();
  } catch {}
  // A second quit request while the flush is still running (tray Exit
  // twice) is held back too; it used to pass straight through and kill it.
  if (flushInProgress) return;
  flushInProgress = true;
  // Renderer first (its last edits POST to the server), then the server
  // flushes its pending emergency snapshot and exits. The vault may live in
  // the install folder, which the next reinstall's uninstaller deletes — this
  // keeps the machine-level copy (%APPDATA%) current.
  requestRendererFlush(timeoutMs)
    .then(() => requestDocsFlush(timeoutMs))
    .then(() => stopBackend(timeoutMs))
    .catch(() => {})
    .then(() => clearPendingClipboard())
    .catch(() => {})
    .then(() => {
      flushBeforeExitDone = true;
      isQuiting = true;
      app.quit();
    });
}

app.on("before-quit", (e) => {
  // Tray Exit, app.quit() from anywhere, and the silent uninstall that
  // precedes a reinstall/update all land here first.
  quitWithFlush(e, 3000);
});


app.on("activate", () => {
  if (mainWindow === null) createWindow();
});

app.on("will-quit", () => {
  // A local LanguageTool JVM this process started must not outlive it.
  try {
    getLanguageTool().stopLocalServer();
  } catch {}
  // The graceful stop (and its emergency flush) ran in quitWithFlush; this
  // only covers paths that skipped it.
  backendStopping = true;
  if (tray) {
    try {
      tray.destroy();
    } catch {}
  }
  if (serverProcess) {
    try {
      serverProcess.kill();
    } catch {}
  }
});
