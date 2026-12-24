#!/usr/bin/env node
// KazVault CLI (R6.1): read secrets from the running, unlocked KazVault app.
//
//   kazvault login                 store a CLI token (create one in Settings → CLI access)
//   kazvault status                check the connection and the token
//   kazvault get NAME [--id ID]    print one secret's value
//   kazvault env NAME… | --label L | --all | --app A [--env E]   print KEY=value lines
//   kazvault run NAME… | --label L | --all | --app A [--env E] -- cmd [args…]
//                                  run a command with the secrets in its environment
//   kazvault logout                forget the stored token
//
// Server URL: --url, INDEXARC_URL, or the runtime file the app writes
// (runtime.json in the per-user state folder, or INDEXARC_RUNTIME_FILE).
// Token: INDEXARC_TOKEN, or the file `login` writes (cli-token in that folder,
// or INDEXARC_TOKEN_FILE). The vault must be unlocked in the app.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";

const EXIT = { ok: 0, error: 1, usage: 2, locked: 3, auth: 4 };
// Same folder as server/cli.ts cliStateDir() — keep the two in sync.
function stateDir() {
  const home = os.homedir();
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "IndexArc", "cli");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "IndexArc", "cli");
  return path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "indexarc");
}
const runtimeFile = process.env.INDEXARC_RUNTIME_FILE || path.join(stateDir(), "runtime.json");
const tokenFile = process.env.INDEXARC_TOKEN_FILE || path.join(stateDir(), "cli-token");

class CliError extends Error {
  constructor(message, code = EXIT.error) {
    super(message);
    this.code = code;
  }
}

// The runtime file and INDEXARC_URL are user-writable input. Only a plain
// http(s) origin is ever used: credentials, paths and query strings from them
// must never end up in a request URL.
function safeServerUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw));
  } catch {
    throw new CliError(`Invalid KazVault server URL: ${raw}`, EXIT.usage);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CliError(`Unsupported KazVault server URL scheme: ${parsed.protocol}`, EXIT.usage);
  }
  if (parsed.username || parsed.password || parsed.search) {
    throw new CliError("The KazVault server URL must not embed credentials or query parameters.", EXIT.usage);
  }
  // The token travels in a header on every request. Plain http is fine on
  // this machine, and nowhere else unless the user says so.
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" || host === "::1" || /^127\./.test(host);
  if (parsed.protocol === "http:" && !loopback && process.env.INDEXARC_ALLOW_HTTP !== "1") {
    throw new CliError("Refusing to send the token over plain http to another machine. Use https, or set INDEXARC_ALLOW_HTTP=1.", EXIT.usage);
  }
  return parsed.origin;
}

function parseArgs(argv) {
  const out = { _: [], rest: null, flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      out.rest = argv.slice(i + 1);
      break;
    }
    if (a === "--all" || a === "--help" || a === "-h") out.flags[a.replace(/^-+/, "")] = true;
    else if (a === "--label" || a === "--id" || a === "--url" || a === "--app" || a === "--env") {
      if (i + 1 >= argv.length) throw new CliError(`${a} needs a value`, EXIT.usage);
      out.flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith("--")) throw new CliError(`Unknown option ${a}`, EXIT.usage);
    else out._.push(a);
  }
  return out;
}

function readRuntime() {
  try {
    return JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
  } catch {
    return null;
  }
}

const PIPE_TIMEOUT_MS = 30_000;

function pipeRequestRaw(pipePath, method, requestPath, body, auth) {
  const payload = {
    method,
    url: requestPath,
    headers: {
      host: "127.0.0.1",
      ...(auth || { authorization: `Bearer ${readToken()}` }),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : "",
  };
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipePath);
    let buf = "";
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };
    // Without these the promise never settled when the server closed the
    // pipe early: the process then exited 0 having printed nothing, and
    // `kazvault run` silently did not run the command.
    const timer = setTimeout(() => finish(reject, new Error("KazVault did not answer in time.")), PIPE_TIMEOUT_MS);
    socket.on("error", (error) => finish(reject, error));
    socket.on("close", () => finish(reject, new Error("KazVault closed the connection without an answer.")));
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const split = buf.indexOf("\n");
      if (split < 0) return;
      let msg;
      try { msg = JSON.parse(buf.slice(0, split)); } catch (error) { finish(reject, error); return; }
      const data = (() => { try { return JSON.parse(msg.bodyText || "{}"); } catch { return {}; } })();
      finish(resolve, { status: msg.status, data });
    });
    socket.write(`${JSON.stringify(payload)}\n`);
  });
}

const CAPTURE_NEEDS_PAIRING =
  "Capture writes to the vault, and CLI tokens are read-only. Set INDEXARC_PAIRING_TOKEN to the server's pairing token, or use the capture shortcut in the desktop app.";

async function pipeRequest(pipePath, method, requestPath, body) {
  const capture = requestPath === "/api/cli/capture";
  const pairing = capture ? (process.env.INDEXARC_PAIRING_TOKEN || "").trim() : "";
  if (capture && !pairing) throw new CliError(CAPTURE_NEEDS_PAIRING, EXIT.auth);
  let result;
  try {
    result = await pipeRequestRaw(pipePath, method, requestPath, body, pairing ? { "x-indexarc-token": pairing } : undefined);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`Cannot reach KazVault: ${error?.message || "no answer"}`);
  }
  const { status, data } = result;
  if (status === 423) throw new CliError("The vault is locked. Unlock KazVault and try again.", EXIT.locked);
  if (status === 401 && capture) throw new CliError("The pairing token was rejected.", EXIT.auth);
  if (status === 401) throw new CliError("The CLI token was rejected (revoked, or the master password changed). Create a new one in Settings → CLI access.", EXIT.auth);
  if (status >= 400) throw new CliError(data.error || `Request failed (${status})`);
  return data;
}

function runtimeUrl() {
  try {
    const j = JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
    return typeof j.url === "string" ? j.url : null;
  } catch {
    return null;
  }
}

function serverUrl(flags) {
  const raw = flags.url || process.env.INDEXARC_URL || runtimeUrl();
  if (raw) return safeServerUrl(raw);
  throw new CliError("KazVault does not seem to be running (no runtime file). Start the app, or set INDEXARC_URL.");
}

function readToken() {
  if (process.env.INDEXARC_TOKEN) return process.env.INDEXARC_TOKEN.trim();
  try {
    return fs.readFileSync(tokenFile, "utf8").trim();
  } catch {
    throw new CliError("No CLI token. Create one in KazVault → Settings → CLI access, then run `kazvault login`.", EXIT.auth);
  }
}

async function api(flags, method, p, body) {
  if (!flags.url && !process.env.INDEXARC_URL) {
    const runtime = readRuntime();
    if (runtime?.pipe) return pipeRequest(runtime.pipe, method, p, body);
  }
  // Capture writes a triage entry; CLI tokens are read-only (server/auth.ts).
  // Send the pairing token when the user provided one explicitly.
  if (p === "/api/cli/capture" && !process.env.INDEXARC_PAIRING_TOKEN) throw new CliError(CAPTURE_NEEDS_PAIRING, EXIT.auth);
  if (p === "/api/cli/capture" && process.env.INDEXARC_PAIRING_TOKEN) {
    const url = serverUrl(flags) + p;
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { "x-indexarc-token": process.env.INDEXARC_PAIRING_TOKEN.trim(), ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new CliError(`Cannot reach KazVault at ${serverUrl(flags)}. Is the app running?`);
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 423) throw new CliError("The vault is locked. Unlock KazVault and try again.", EXIT.locked);
    if (res.status === 401) throw new CliError("Capture requires the desktop pairing token (INDEXARC_PAIRING_TOKEN), not a read-only CLI token.", EXIT.auth);
    if (!res.ok) throw new CliError(data.error || `Request failed (${res.status})`);
    return data;
  }
  const url = serverUrl(flags) + p;
  const token = readToken();
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new CliError(`Cannot reach KazVault at ${serverUrl(flags)}. Is the app running?`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 423) throw new CliError("The vault is locked. Unlock KazVault and try again.", EXIT.locked);
  if (res.status === 401) throw new CliError("The CLI token was rejected (revoked, or the master password changed). Create a new one in Settings → CLI access.", EXIT.auth);
  if (!res.ok) {
    const extra = Array.isArray(data.candidates) ? "\n" + data.candidates.map((c) => `  ${c.id}  ${c.name}`).join("\n") : "";
    throw new CliError((data.error || `Request failed (${res.status})`) + extra);
  }
  return data;
}

// One KEY=value line that is safe both in a .env file and when a shell
// sources it. Single quotes are literal everywhere, so they are used whenever
// the value allows it. A value with a quote or a line break falls back to
// double quotes, where backticks are escaped too: an unescaped `cmd` in a
// secret would run when the file is sourced.
function envQuote(v) {
  if (/^[A-Za-z0-9_./:@%+-]*$/.test(v)) return v;
  if (!/['\n\r]/.test(v)) return `'${v}'`;
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/`/g, "\\`").replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

function envBody(args) {
  // --app (and --env) narrow any selection to one application; alone, --app
  // takes every key of that application (and environment).
  if (args.flags.env && !args.flags.app) throw new CliError("--env needs --app.", EXIT.usage);
  const scope = args.flags.app ? { app: args.flags.app, ...(args.flags.env ? { env: args.flags.env } : {}) } : {};
  if (args.flags.all) return { all: true, ...scope };
  if (args.flags.label) return { label: args.flags.label, ...scope };
  if (args._.length) return { names: args._, ...scope };
  if (args.flags.app) return scope;
  throw new CliError("Name the secrets, or pass --label LABEL, --app APP or --all.", EXIT.usage);
}

async function fetchEnv(args) {
  const data = await api(args.flags, "POST", "/api/cli/env", envBody(args));
  if (data.missing?.length) throw new CliError(`Not found: ${data.missing.join(", ")}`);
  return data.env;
}

// The server hands back KEY=value pairs. Each name must be a real environment
// variable name and must not redirect the child's loader or shell.
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BLOCKED_ENV = new Set([
  "PATH", "PATHEXT", "COMSPEC", "NODE_OPTIONS", "NODE_PATH",
  "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH",
  "PYTHONPATH", "PERL5LIB", "RUBYOPT", "BASH_ENV", "ENV", "SHELLOPTS", "PROMPT_COMMAND",
]);

function childEnvironment(env) {
  const out = { ...process.env };
  for (const [k, v] of Object.entries(env || {})) {
    if (!ENV_NAME_RE.test(k)) throw new CliError(`Refusing environment variable with an invalid name: ${JSON.stringify(k)}.`);
    const blocked = process.platform === "win32" ? BLOCKED_ENV.has(k.toUpperCase()) : BLOCKED_ENV.has(k);
    if (blocked) throw new CliError(`Refusing to override ${k}: it changes how the child process is loaded.`);
    if (typeof v !== "string" || v.includes("\0")) throw new CliError(`Refusing ${k}: the value must be a string without NUL bytes.`);
    out[k] = v;
  }
  return out;
}

// Windows: resolve `npm`, `tsc`, … to a real file (PATHEXT) so the command
// never has to go through a shell. Batch files are the one exception: they can
// only be started by cmd.exe, which is invoked explicitly with fixed flags.
function resolveCommand(cmd) {
  if (process.platform !== "win32") return { file: cmd, isBatch: false };
  if (/[\\/]/.test(cmd) || path.extname(cmd)) return { file: cmd, isBatch: /\.(cmd|bat)$/i.test(cmd) };
  const exts = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = path.join(dir, cmd + ext.toLowerCase());
      if (fs.existsSync(candidate)) return { file: candidate, isBatch: /\.(cmd|bat)$/i.test(candidate) };
    }
  }
  return { file: cmd, isBatch: false };
}

async function readStdinLine() {
  if (process.stdin.isTTY) process.stderr.write("Paste the CLI token: ");
  const chunks = [];
  for await (const c of process.stdin) {
    chunks.push(c);
    if (String(c).includes("\n")) break;
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8").trim();
}

const HELP = `KazVault CLI

  kazvault login                          store a CLI token (Settings → CLI access)
  kazvault status                         check the connection and token
  kazvault get NAME [--id ID]             print one secret
  kazvault env NAME… | --label L | --all  print KEY=value lines
  kazvault run NAME… | --label L | --all -- cmd [args…]
      add --app APP [--env ENV] to take the keys of one application
  kazvault capture TEXT                   add TEXT to the triage inbox (needs INDEXARC_PAIRING_TOKEN)
  kazvault logout                         forget the stored token

Options: --url URL (or INDEXARC_URL). Token: INDEXARC_TOKEN or the login file.
The old command name, indexarc, still works.
Exit codes: 0 ok, 1 error, 2 usage, 3 vault locked, 4 token missing/rejected.`;

async function main(argv) {
  const [cmd, ...rest] = argv;
  const args = parseArgs(rest);
  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return EXIT.ok;
    case "login": {
      if (args._[0]) console.error("Note: a token given as an argument stays in your shell history. Prefer `kazvault login` and paste it when asked.");
      const t = args._[0] || (await readStdinLine());
      if (!/^iax_[A-Za-z0-9_-]{43}$/.test(t)) throw new CliError("That does not look like an KazVault CLI token (iax_…).", EXIT.usage);
      fs.mkdirSync(path.dirname(tokenFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(tokenFile, t + "\n", { mode: 0o600 });
      // `mode` only applies when the file is created: tighten an existing one too.
      try { fs.chmodSync(tokenFile, 0o600); } catch {}
      console.error(`Saved to ${tokenFile}`);
      return EXIT.ok;
    }
    case "logout":
      fs.rmSync(tokenFile, { force: true });
      console.error("Token removed.");
      return EXIT.ok;
    case "status": {
      // Packaged Electron has no TCP listener: prefer its user-local named pipe.
      const runtime = readRuntime();
      if (!args.flags.url && !process.env.INDEXARC_URL && runtime?.pipe) {
        const pipePath = runtime.pipe;
        let result;
        try { result = await pipeRequestRaw(pipePath, "GET", "/api/cli/secret"); }
        catch { throw new CliError(`Cannot reach KazVault at ${pipePath}.`); }
        if (result.status === 423) throw new CliError(`Connected to ${pipePath}, but the vault is locked.`, EXIT.locked);
        if (result.status === 401) throw new CliError(`Connected to ${pipePath}, but the token was rejected.`, EXIT.auth);
        if (result.status === 400 && /name or id/i.test(String(result.data?.error || ""))) {
          console.log("Connected to KazVault; token OK; vault unlocked.");
          return EXIT.ok;
        }
        if (result.status >= 400) throw new CliError(result.data?.error || `Request failed (${result.status})`);
        console.log("Connected to KazVault; token OK; vault unlocked.");
        return EXIT.ok;
      }

      const url = serverUrl(args.flags);
      // An empty read: 400 means connected and authorised.
      const res = await fetch(url + "/api/cli/secret", { headers: { Authorization: `Bearer ${readToken()}` } }).catch(() => null);
      if (!res) throw new CliError(`Cannot reach KazVault at ${url}.`);
      if (res.status === 423) throw new CliError(`Connected to ${url}, but the vault is locked.`, EXIT.locked);
      if (res.status === 401) throw new CliError(`Connected to ${url}, but the token was rejected.`, EXIT.auth);
      // Only KazVault answers an empty read with this 400. Any other status
      // (a 404 or 500 from some other server on that port) is not "OK".
      const probe = await res.json().catch(() => ({}));
      if (res.status !== 400 || !/name or id/i.test(String(probe?.error || ""))) {
        throw new CliError(`${url} answered, but not like KazVault (status ${res.status}).`);
      }
      console.log("Connected to KazVault; token OK; vault unlocked.");
      return EXIT.ok;
    }
    case "capture": {
      // Text after `--` is taken as written, so it may start with dashes.
      const typed = [...args._, ...(args.rest || [])].join(" ").trim();
      let text = typed;
      if (!text && !process.stdin.isTTY) {
        const chunks = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        text = Buffer.concat(chunks).toString("utf8").trim();
      }
      if (!text) throw new CliError("Usage: kazvault capture TEXT", EXIT.usage);
      const data = await api(args.flags, "POST", "/api/cli/capture", { text });
      // The id is remote data: only a plain identifier may reach the log.
      const id = typeof data.id === "string" ? data.id : "";
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new CliError("The server returned an unexpected entry id.");
      console.log(id);
      return EXIT.ok;
    }
    case "get": {
      if (!args.flags.id && args._.length !== 1) throw new CliError("Usage: kazvault get NAME (or --id ID)", EXIT.usage);
      const q = args.flags.id ? `id=${encodeURIComponent(args.flags.id)}` : `name=${encodeURIComponent(args._[0])}`;
      const data = await api(args.flags, "GET", `/api/cli/secret?${q}`);
      if (typeof data.value !== "string") throw new CliError("The server returned no value for that secret.");
      process.stdout.write(data.value + (process.stdout.isTTY ? "\n" : ""));
      return EXIT.ok;
    }
    case "env": {
      const env = await fetchEnv(args);
      for (const [k, v] of Object.entries(env)) process.stdout.write(`${k}=${envQuote(v)}\n`);
      return EXIT.ok;
    }
    case "run": {
      if (!args.rest?.length) throw new CliError("Usage: kazvault run NAME… -- command [args…]", EXIT.usage);
      const env = await fetchEnv(args);
      const childEnv = childEnvironment(env);
      const [cmd, ...cmdArgs] = args.rest;
      const resolved = resolveCommand(cmd);
      let child;
      if (resolved.isBatch) {
        const quote = (a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);
        const line = [resolved.file, ...cmdArgs].map(quote).join(" ");
        const comspec = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
        // /d skips AutoRun and /s preserves the outer quotes around the line.
        // Verbatim arguments: the line is already quoted for cmd.exe, and
        // Node's default Windows quoting would mangle it.
        child = spawn(comspec, ["/d", "/s", "/c", `"${line}"`], { stdio: "inherit", env: childEnv, windowsVerbatimArguments: true });
      } else {
        child = spawn(resolved.file, cmdArgs, { stdio: "inherit", env: childEnv });
      }
      for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
      return await new Promise((resolve) => {
        child.on("error", (e) => {
          console.error(`indexarc: ${e.message}`);
          resolve(127);
        });
        child.on("exit", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
      });
    }
    default:
      throw new CliError(`Unknown command "${cmd}". Run \`kazvault help\`.`, EXIT.usage);
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    console.error(`indexarc: ${e.message}`);
    process.exit(e instanceof CliError ? e.code : EXIT.error);
  }
);
