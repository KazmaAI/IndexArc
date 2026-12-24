"use strict";

const http = require("http");
const https = require("https");
const { spawnSync, spawn } = require("child_process");
const { childEnv } = require("./child-env.cjs");
const fs = require("fs");
const path = require("path");

const LT_JAR_NAME = "languagetool.jar";

/** A free loopback port, chosen by the OS. A fixed port (8081) meant any
 *  process already listening there received note text as "LanguageTool". */
function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = require("net").createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** True only for a real LanguageTool /v2/check answer. */
function looksLikeLanguageTool(res) {
  return !!res && Array.isArray(res.matches) && /languagetool/i.test(String(res.software && res.software.name));
}
const LT_PUBLIC_API = "https://languagetool.org/api/v2";

// EGRESS GATE (audit H2): the public LanguageTool API posts note words to
// languagetool.org. Disabled unless the embedded server explicitly opts in
// via INDEXARC_LT_PUBLIC=1 (bound to the languagetool_enabled setting,
// default OFF). The local jar on localhost needs no gate.
function publicApiAllowed() {
  return process.env.INDEXARC_LT_PUBLIC === "1";
}

class LanguageToolService {
  constructor() {
    this.serverProcess = null;
    this.localUrl = null;
    // "auto"  = not yet determined — first _ensureAvailable() tries to start
    //           the local jar, then the (opt-in) public API.
    // "local" / "public" = available via that mode.
    // "none"  = DETERMINED unavailable — terminal, don't retry per keystroke.
    // The old code started at "none", so _ensureAvailable() returned false on
    // the very first call and startLocalServer() was unreachable.
    this.mode = "auto";
    // Requests in flight that must not leave the machine (locked vault, or a
    // protected note). While any is running, nothing goes to the public API.
    this._localOnly = 0;
    this._starting = null;
    this._checkCache = new Map();
    this._suggestCache = new Map();
    this.cacheTtl = 5 * 60 * 1000;
  }

  _httpRequest(options, body) {
    return new Promise((resolve, reject) => {
      const protocol = options.protocol === "https:" ? https : http;
      const MAX_RESPONSE_BYTES = 2_000_000;
      let settled = false;
      const req = protocol.request(options, (res) => {
        let data = "";
        let bytes = 0;
        res.on("data", (chunk) => {
          if (settled) return;
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            settled = true;
            try { res.destroy(); } catch {}
            try { req.destroy(); } catch {}
            reject(new Error(`LanguageTool response exceeds ${MAX_RESPONSE_BYTES} bytes`));
            return;
          }
          data += chunk;
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error(`Invalid JSON response: ${e.message}`));
          }
        });
      });
      req.on("error", reject);
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error("Request timeout"));
      });
      if (body) req.write(body);
      req.end();
    });
  }

  _findJava() {
    const isWin = process.platform === "win32";
    // Absolute System32 path on Windows: a hijacked PATH or working directory
    // must not decide which where.exe runs.
    const which = isWin
      ? path.join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "System32", "where.exe")
      : "which";
    try {
      const res = spawnSync(which, ["java"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        timeout: 5000,
      });
      if (res && res.status === 0 && res.stdout) {
        const javaPath = res.stdout.trim().split(/\r?\n/)[0];
        if (javaPath && fs.existsSync(javaPath)) return javaPath;
      }
    } catch { }
    return null;
  }

  _findJar() {
    // Only locations that belong to the app itself. The working directory is
    // whatever folder the app was launched from (a document's folder, a
    // download folder): a jar found there would be executed at startup.
    const candidates = [
      path.join(__dirname, "..", "assets", LT_JAR_NAME),
      path.join(__dirname, "..", "..", "assets", LT_JAR_NAME),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  async startLocalServer() {
    if (this.mode === "local" && this.localUrl) return true;
    if (this.mode === "local" && !this.localUrl) this.stopLocalServer();

    const jarPath = this._findJar();
    if (!jarPath) {
      console.log("[langtool] No languagetool.jar found, cannot start local server");
      return false;
    }

    const javaPath = this._findJava();
    if (!javaPath) {
      console.log("[langtool] Java not found, cannot start local server");
      return false;
    }

    try {
      const res = spawnSync(javaPath, ["-version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        timeout: 5000,
      });
      if (!res || res.status !== 0) {
        console.log("[langtool] Java runtime check failed");
        return false;
      }
    } catch {
      console.log("[langtool] Java runtime check failed");
      return false;
    }

    let port;
    try {
      port = await freeLoopbackPort();
    } catch {
      console.log("[langtool] No free loopback port");
      return false;
    }

    return new Promise((resolve) => {
      try {
        // No --allow-origin: only this process talks to it, never a browser.
        this.serverProcess = spawn(javaPath, [
          "-jar", jarPath,
          "--server",
          "--port", String(port),
        ], {
          detached: false,
          stdio: ["ignore", "ignore", "ignore"],
          windowsHide: true, // java.exe would otherwise open a console window
          env: childEnv(),
        });

        this.serverProcess.on("error", (err) => {
          console.log(`[langtool] Server process error: ${err.message}`);
          this.serverProcess = null;
          this.localUrl = null;
          this.mode = "none";
          resolve(false);
        });

        this.serverProcess.on("exit", (code) => {
          console.log(`[langtool] Server process exited with code ${code}`);
          this.serverProcess = null;
          this.localUrl = null;
          this.mode = "none";
        });

        const startTime = Date.now();
        const checkInterval = setInterval(async () => {
          if (Date.now() - startTime > 15000) {
            clearInterval(checkInterval);
            if (this.serverProcess) {
              try { this.serverProcess.kill(); } catch { }
              this.serverProcess = null;
            }
            this.localUrl = null;
            this.mode = "none";
            resolve(false);
            return; // don't probe once we've given up
          }
          try {
            const child = this.serverProcess;
            const probe = await this._httpRequest({
              hostname: "127.0.0.1",
              port,
              path: "/v2/check",
              method: "POST",
              headers: { "Content-Type": "application/json" },
            }, JSON.stringify({ text: "test", language: "en-US" }));
            // Handshake: our child must still be running and the answer
            // must come from LanguageTool — not whatever grabbed the port.
            if (!child || child.exitCode !== null || child !== this.serverProcess || !looksLikeLanguageTool(probe)) return;
            clearInterval(checkInterval);
            this.localUrl = `http://127.0.0.1:${port}`;
            this.mode = "local";
            console.log(`[langtool] Local server started at ${this.localUrl}`);
            resolve(true);
          } catch { }
        }, 500);
      } catch (e) {
        console.log(`[langtool] Failed to start local server: ${e.message}`);
        resolve(false);
      }
    });
  }

  stopLocalServer() {
    if (this.serverProcess) {
      try { this.serverProcess.kill(); } catch { }
      this.serverProcess = null;
    }
    this.localUrl = null;
    this.mode = "none";
  }

  _pingPublicApi() {
    return new Promise((resolve) => {
      const urlObj = new URL(`${LT_PUBLIC_API}/languages`);
      const req = (urlObj.protocol === "https:" ? https : http).get(
        {
          hostname: urlObj.hostname,
          port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
          path: urlObj.pathname,
          headers: { "User-Agent": "KazVault/2.0" },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode >= 200 && res.statusCode < 500);
        }
      );
      req.setTimeout(3000, () => {
        req.destroy();
        resolve(false);
      });
      req.on("error", () => resolve(false));
    });
  }

  async _ensureAvailable() {
    if (this.mode === "local" && this.localUrl) return true;
    // Consent is re-read on EVERY request: revoking languagetool_enabled
    // used to leave a session that had already picked "public" posting note
    // text to the public API until restart.
    if (this.mode === "public") {
      if (publicApiAllowed()) return true;
      this.mode = "none";
      console.log("[langtool] Public API consent revoked — stopped using it");
      return false;
    }
    if (this.mode === "none") return false;

    // Single-flight: concurrent checks during startup must not spawn a jar
    // each — memoize the determination attempt.
    if (!this._starting) {
      this._starting = (async () => {
        const started = await this.startLocalServer();
        if (started) return true;
        if (publicApiAllowed()) {
          const reachable = await this._pingPublicApi();
          if (reachable) {
            this.mode = "public";
            console.log("[langtool] Using public API fallback (opted in)");
            return true;
          }
        }
        this.mode = "none";
        console.log("[langtool] Local server unavailable — using local SymSpell engines");
        return false;
      })().finally(() => {
        this._starting = null;
      });
    }
    return this._starting;
  }

  async _post(url, body) {
    const urlObj = new URL(url);
    return this._httpRequest({
      protocol: urlObj.protocol, // https for the public API (was always plain http)
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "KazVault/2.0",
      },
    }, JSON.stringify(body));
  }

  /** Run `fn` with the public API switched off for its whole duration. */
  async runLocalOnly(fn) {
    this._localOnly++;
    try {
      return await fn();
    } finally {
      this._localOnly--;
    }
  }

  _publicOk() {
    return publicApiAllowed() && this._localOnly === 0;
  }

  /** Can a check be answered right now (as opposed to merely configured)? */
  usableNow() {
    if (this.mode === "local") return true;
    return this.mode === "public" && this._publicOk();
  }

  async check(text, language) {
    if (!await this._ensureAvailable()) return [];

    const cacheKey = `${language}:${text}`;
    const cached = this._checkCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.cacheTtl) return cached.result;

    let result;
    try {
      if (this.mode === "local") {
        result = await this._post(`${this.localUrl}/v2/check`, { text, language });
      } else if (this.mode === "public" && this._publicOk()) {
        result = await this._post(`${LT_PUBLIC_API}/check`, { text, language });
      } else {
        return [];
      }
    } catch (e) {
      console.log(`[langtool] Check failed: ${e.message}`);
      if (this.mode === "local" && this._publicOk()) {
        this.mode = "public";
        try {
          result = await this._post(`${LT_PUBLIC_API}/check`, { text, language });
        } catch {
          return [];
        }
      } else {
        return [];
      }
    }

    this._checkCache.set(cacheKey, { result, ts: Date.now() });
    if (this._checkCache.size > 500) {
      const firstKey = this._checkCache.keys().next().value;
      this._checkCache.delete(firstKey);
    }

    return result.matches || [];
  }

  async suggest(word, language, limit) {
    const max = typeof limit === "number" && limit > 0 ? limit : 6;
    const cacheKey = `${language}:${word}:${max}`;
    const cached = this._suggestCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.cacheTtl) return cached.result;

    const matches = await this.check(word, language);
    const suggestions = [];
    const seen = new Set();
    for (const m of matches) {
      for (const r of m.replacements || []) {
        if (!seen.has(r.value)) {
          seen.add(r.value);
          suggestions.push(r.value);
        }
      }
      if (suggestions.length >= max) break;
    }

    const result = suggestions.slice(0, max);
    this._suggestCache.set(cacheKey, { result, ts: Date.now() });
    return result;
  }

  getAvailable() {
    return this.mode === "local" || this.mode === "public";
  }

  getMode() {
    return this.mode;
  }
}

let globalLt = null;

function getLanguageTool() {
  if (!globalLt) globalLt = new LanguageToolService();
  return globalLt;
}

async function ensureLanguageTool() {
  const lt = getLanguageTool();
  await lt._ensureAvailable();
  return lt;
}

module.exports = {
  LanguageToolService,
  getLanguageTool,
  ensureLanguageTool,
};