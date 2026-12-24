#!/usr/bin/env node
"use strict";

// Installer upgrade proof: a real IndexArc install, with a real encrypted
// vault, upgraded by the KazVault installer while the old app is running.
// Unlike the other packaged tests this uses the machine's own install folder,
// registry and app profile, because those are what the upgrade must keep.
//
// Needs the old installer (IndexArc-Setup-*.exe) somewhere under ./legacy and
// the new one in ./dist-desktop.
//
// SAFETY: runs ONLY on a throwaway machine (CI). On a real one it would
// replace the installed app and delete its vault folder.

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

const SYS32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
const REG = path.join(SYS32, "reg.exe");
const PASSWORD = "Upgrade-proof-passphrase-42!";
const SECRET = "sk-upgrade-proof-12345";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(name, ok, detail) {
  if (!ok) throw new Error(`${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail).slice(0, 300)}`}`);
  console.log(`[rebrand-upgrade] ok: ${name}`);
}

function regQuery(...args) {
  try {
    return execFileSync(REG, ["query", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}
const regValue = (key, name) => (/REG_(?:EXPAND_)?SZ\s+(\S.*)$/m.exec(regQuery(key, ...(name ? ["/v", name] : ["/ve"]))) || [])[1]?.trim() || "";

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** Start the installed app and talk to its page over CDP. */
async function start(exe) {
  const port = await freePort();
  const child = spawn(exe, [`--remote-debugging-port=${port}`], { stdio: "ignore" });
  const exited = new Promise((r) => child.once("exit", () => r(true)));
  let page = null;
  for (let i = 0; i < 180 && !page; i++) {
    await sleep(500);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = targets.find((t) => t.type === "page" && /^indexarc:\/\/app/.test(t.url));
    } catch {}
  }
  if (!page) throw new Error(`${path.basename(exe)} opened no window`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const resolve = waiting.get(m.id);
    waiting.delete(m.id);
    if (typeof resolve === "function") resolve(m);
  };
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  for (let i = 0; i < 60 && !(await evaluate("document.querySelectorAll('input').length > 0")); i++) await sleep(500);
  const api = (method, route, body) => evaluate(
    `fetch(${JSON.stringify("/api" + route)}, { method: "${method}", headers: { "Content-Type": "application/json" }${body ? `, body: ${JSON.stringify(JSON.stringify(body))}` : ""} }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`
  );
  return { api, evaluate, exited, child, close: () => { void send("Browser.close"); } };
}

async function main() {
  if (process.platform !== "win32") throw new Error("Windows only");
  if (process.env.CI !== "true") throw new Error("refusing to run outside CI: this replaces the installed app and writes to its real vault folder");
  const legacyDir = path.join(__dirname, "..", "legacy");
  const legacyName = fs.readdirSync(legacyDir, { recursive: true }).map(String).find((f) => /(^|[\\/])IndexArc-Setup-[\d.]+\.exe$/.test(f));
  if (!legacyName) throw new Error("no IndexArc-Setup-*.exe under ./legacy");
  const legacy = path.join(legacyDir, legacyName);
  const dist = path.join(__dirname, "..", "dist-desktop");
  const setupName = fs.readdirSync(dist).filter((f) => /^KazVault-Setup-.*\.exe$/.test(f)).sort().pop();
  if (!setupName) throw new Error("no KazVault-Setup-*.exe in dist-desktop — build first");

  // Start clean: a previous test may have left stub data in the folder.
  const home = path.join(os.homedir(), ".IndexArc");
  for (const d of [home, path.join(process.env.APPDATA, "indexarc")]) fs.rmSync(d, { recursive: true, force: true });
  try { execFileSync(REG, ["delete", "HKCU\\Software\\IndexArc", "/f"], { stdio: "ignore" }); } catch {}

  execFileSync(legacy, ["/S"], { stdio: "ignore" });
  const root = regValue("HKCU\\Software\\IndexArc", "InstallLocation");
  check("IndexArc is installed", fs.existsSync(path.join(root, "IndexArc.exe")), root);

  const old = await start(path.join(root, "IndexArc.exe"));
  let r = await old.api("POST", "/vault/setup-password", { password: PASSWORD, confirm_word: "ENCRYPT" });
  check("IndexArc: vault encrypted", r?.status === 200, r);
  r = await old.api("POST", "/entries/save", { name: "UPGRADE_KEY", value: SECRET, type: "api_key", family: "secret" });
  check("IndexArc: secret saved", r?.status === 200, r);
  r = await old.api("POST", "/settings", { gemini_api_key: "AIza-upgrade-proof" });
  check("IndexArc: AI key saved", r?.status === 200, r);
  // A file type the user turned on in Settings.
  const command = "HKCU\\Software\\Classes\\IndexArc.md\\shell\\open\\command";
  execFileSync(REG, ["add", command, "/ve", "/d", `"${path.join(root, "IndexArc.exe")}" "%1"`, "/f"], { stdio: "ignore" });
  // The old uninstaller, which Setup runs first, deletes this folder.
  const snapshot = path.join(home, "emergency", "indexarc-emergency-proof.iabak");
  fs.mkdirSync(path.dirname(snapshot), { recursive: true });
  fs.writeFileSync(snapshot, "kept");
  await sleep(15_000); // Chromium writes its profile with a delay

  // The old app is still open, as it usually is when someone upgrades.
  execFileSync(path.join(dist, setupName), ["/S"], { stdio: "ignore" });
  check("the old app was closed", await Promise.race([old.exited, sleep(5_000).then(() => false)]));
  check("same install folder", regValue("HKCU\\Software\\IndexArc", "InstallLocation") === root, regValue("HKCU\\Software\\IndexArc", "InstallLocation"));
  check("KazVault.exe is next to data/", fs.existsSync(path.join(root, "KazVault.exe")) && fs.existsSync(path.join(root, "data", "vault.json")), fs.readdirSync(root));
  check("emergency snapshots are kept", fs.existsSync(snapshot) && fs.readFileSync(snapshot, "utf8") === "kept");
  check("no copy of them is left behind", !fs.existsSync(path.join(os.homedir(), ".IndexArc-emergency-during-update")));
  check("no IndexArc program files are left", !fs.readdirSync(root).some((f) => /IndexArc.*\.exe$/i.test(f)), fs.readdirSync(root));
  check("no nested KazVault folder", !fs.existsSync(path.join(root, "KazVault")));
  const names = regQuery("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "/s", "/v", "DisplayName").match(/(IndexArc|KazVault)[^\r\n]*/g) || [];
  check("one entry in Installed apps, named KazVault", names.length === 1 && names[0].startsWith("KazVault"), names);
  const menu = path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs");
  check("Start menu shows KazVault only", fs.existsSync(path.join(menu, "KazVault.lnk")) && !fs.existsSync(path.join(menu, "IndexArc.lnk")), fs.readdirSync(menu));

  const app = await start(path.join(root, "KazVault.exe"));
  check("the window is called KazVault", (await app.evaluate("document.title")) === "KazVault");
  check("the vault starts locked", (await app.api("GET", "/entries"))?.status === 423);
  r = await app.api("POST", "/vault/unlock", { password: PASSWORD });
  check("the old password unlocks it", r?.status === 200, r);
  r = await app.api("GET", "/entries");
  check("the secret is there", JSON.stringify(r?.body).includes("UPGRADE_KEY"), r);
  r = await app.api("GET", "/settings");
  check("the AI key still opens", r?.body?.gemini_api_key_configured === true, r?.body?.gemini_api_key_configured);
  for (let i = 0; i < 20 && !/KazVault\.exe/.test(regValue(command)); i++) await sleep(500);
  check("the file type opens KazVault", /KazVault\.exe/.test(regValue(command)), regValue(command));
  app.close();
  await Promise.race([app.exited, sleep(15_000)]);
  console.log("[rebrand-upgrade] PASS");
}

main().then(() => process.exit(0), (e) => {
  console.error(`[rebrand-upgrade] FAIL: ${e.message}`);
  process.exit(1);
});
