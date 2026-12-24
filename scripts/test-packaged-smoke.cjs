// Packaged-app smoke test: launch the electron-builder unpacked app
// (dist-desktop/win-unpacked/KazVault.exe) against a fresh temp vault root
// and verify it reaches first-run password setup over CDP.
//
// Why not Playwright's _electron.launch? Packaged builds disable Node CLI
// inspect via Electron fuses (enableNodeCliInspectArguments: false), which
// Playwright's Electron driver requires. CDP over --remote-debugging-port
// works without the inspector and still proves the packaged-only paths:
// ASAR integrity gate, fuse enforcement, manifest location, resource
// resolution, utility-process backend boot, and window load.
//
// Run after `electron-builder --win dir` (or desktop:win packaging).
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// Everything the app writes outside its vault folder goes to the temp root
// too, so a run never touches the real app on this machine.
function isolatedEnv(root) {
  return {
    ...process.env,
    INDEXARC_ROOT: root,
    INDEXARC_EMERGENCY_DIR: path.join(root, "emergency"),
    INDEXARC_RUNTIME_FILE: path.join(root, "runtime.json"),
  };
}

async function waitForPage(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find(
          (t) => t.type === "page" && t.webSocketDebuggerUrl && /indexarc:\/\/app\/|127\.0\.0\.1|localhost/.test(t.url || "")
        );
        if (page) return page;
        lastError = `targets: ${targets.map((t) => `${t.type}:${t.url}`).join(", ")}`;
      }
    } catch (e) {
      lastError = e.message;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no CDP page target within ${timeoutMs}ms (${lastError})`);
}

function cdpEvaluate(wsUrl, expression, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error("CDP evaluate timed out"));
    }, timeoutMs);
    ws.onopen = () => {
      ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          ws.close();
          if (msg.error) reject(new Error(`CDP error: ${JSON.stringify(msg.error)}`));
          else resolve(msg.result?.result?.value);
        }
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    };
    ws.onerror = (e) => {
      clearTimeout(timer);
      reject(new Error(`CDP websocket error: ${e.message || "unknown"}`));
    };
  });
}

async function main() {
  const exe =
    process.platform === "win32"
      ? path.join(process.cwd(), "dist-desktop", "win-unpacked", "KazVault.exe")
      : null;
  if (!exe || !fs.existsSync(exe)) {
    console.error(`[packaged-smoke] packaged app not found at ${exe}. Run electron-builder first.`);
    process.exit(1);
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-packaged-smoke-"));
  const port = await freePort();
  const logs = [];
  // Dedicated user-data dir: the single-instance lock keys off it, so the
  // smoke must not collide with a normally-running KazVault on the machine.
  const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${path.join(root, "profile")}`], {
    env: isolatedEnv(root),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: false,
  });
  child.stdout?.on("data", (d) => logs.push(String(d)));
  child.stderr?.on("data", (d) => logs.push(String(d)));

  try {
    const page = await waitForPage(port, 90_000);
    // Fresh vault root: packaged app must reach first-run password setup.
    // Reaching this screen at all means the ASAR integrity gate passed —
    // a failed check exits with a dialog before any window content loads.
    const deadline = Date.now() + 60_000;
    let probe = null;
    while (Date.now() < deadline) {
      probe = await cdpEvaluate(
        page.webSocketDebuggerUrl,
        `({ready: document.readyState, pw: document.querySelectorAll('input[type="password"]').length, url: location.href})`
      ).catch(() => null);
      if (probe && probe.pw >= 1) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!probe || probe.pw < 1) {
      throw new Error(`password setup not reached (probe=${JSON.stringify(probe)})`);
    }
    const text = logs.join("");
    if (/integrity check failed/i.test(text)) throw new Error("dist integrity check failed in packaged app");
    if (!/dist integrity OK/i.test(text)) {
      console.log("[packaged-smoke] note: integrity OK line not captured in stdout (window load is the gate proof)");
    }
    console.log(`[packaged-smoke] packaged app OK at ${page.url} pwInputs=${probe.pw} (root ${root})`);
  } finally {
    try {
      if (process.platform === "win32") {
        const { execFileSync } = require("child_process");
        // Absolute System32 path: never let PATH pick taskkill.exe (Sonar S4036).
        const taskkill = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
        execFileSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        child.kill("SIGKILL");
      }
    } catch {}
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {}
  }
}

// Second proof: the integrity gate actually refuses. One byte is appended to
// the unpacked server bundle; the app must say why and exit with an
// error, without loading its window. The reason is read from stderr, so no
// error box appears on the screen. The file is restored afterwards.
async function tamperCheck() {
  const exe = path.join(process.cwd(), "dist-desktop", "win-unpacked", "KazVault.exe");
  const target = path.join(process.cwd(), "dist-desktop", "win-unpacked", "resources", "app.asar.unpacked", "dist", "server.cjs");
  let original;
  try {
    original = fs.readFileSync(target);
  } catch {
    throw new Error(`tamper target not found: ${target}`);
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-packaged-tamper-"));
  const port = await freePort();
  fs.writeFileSync(target, Buffer.concat([original, Buffer.from("\n// tampered\n")]));
  const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${path.join(root, "profile")}`], {
    env: { ...isolatedEnv(root), INDEXARC_ERRORS_TO_STDERR: "1" },
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: false,
  });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  const exited = new Promise((resolve) => child.once("close", (code) => resolve({ code })));
  try {
    const page = waitForPage(port, 25_000).then((p) => ({ page: p }), () => ({ timedOut: true }));
    const result = await Promise.race([exited, page]);
    if (result.page) throw new Error(`a modified server bundle was loaded anyway (${result.page.url})`);
    if (result.timedOut) throw new Error("a modified server bundle was not loaded, but the app did not exit either");
    if (result.code !== 1) throw new Error(`expected exit code 1 for a modified bundle, got ${result.code}`);
    if (!/server\.cjs: hash mismatch/.test(stderr)) throw new Error(`the refusal did not name the modified file: ${stderr.slice(-400)}`);
    console.log("[packaged-smoke] tamper check OK: a modified dist file is refused");
  } finally {
    try {
      const { execFileSync } = require("child_process");
      const taskkill = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
      execFileSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {}
    fs.writeFileSync(target, original);
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {}
  }
}

main()
  .then(() => (process.platform === "win32" ? tamperCheck() : undefined))
  .catch((error) => {
    console.error(`[packaged-smoke] FAILED: ${error && error.message ? error.message : error}`);
    process.exit(1);
  });
