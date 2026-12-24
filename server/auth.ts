import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { isHosted, normalizeHost, parseHostedConfig } from "./hosted.js";
import { verifyCloudflareAccessJwt } from "./cloudflareAccess.js";

// One random token per server process. Every /api request must present it as
// the X-IndexArc-Token header (with the narrow exemptions below). This is what
// stops a malicious web page from talking to the vault API:
//   • DNS rebinding → blocked by the Host allowlist (a rebound page sends the
//     attacker's hostname, never 127.0.0.1/localhost).
//   • Forged cross-site form POST / fetch → the attacker's page can never read
//     the token cross-origin, and cross-site Sec-Fetch-Site requests are
//     rejected outright.
// The token reaches the renderer through the Electron preload bridge, or via
// GET /api/auth/bootstrap for plain-browser use (same-origin + loopback only).
// The Electron shell mints the token and passes it in this process's env (the
// server runs in a utilityProcess); a standalone `node dist/server.cjs` makes
// its own.
const envToken = process.env.INDEXARC_API_TOKEN;
const token = envToken && /^[0-9a-fA-F]{64}$/.test(envToken)
  ? envToken
  : isHosted()
    ? "" // Hosted startup validates the original value; never replace it with randomness.
    : crypto.randomBytes(32).toString("hex");

// Non-reversible proof-of-identity for the readiness probe: the Electron
// shell computes the same value from the token it holds and refuses to load
// any window content from a server that doesn't match. A port squatter can
// answer 200 on /api/ping but cannot know this value. (SHA-256 of a
// 256-bit random token — not a secret leak; it IS the token's fingerprint.)
export function serverIdentity(): string {
  return crypto.createHash("sha256").update(token).digest("hex").slice(0, 16);
}

// Kept in env for in-process tests; shared/child-env.cjs strips it from any
// third-party child this process spawns. Hosted mode never rewrites a malformed
// caller-supplied value before startup validation can reject it.
if (!isHosted()) (process.env as Record<string, string | undefined>).INDEXARC_API_TOKEN = token;

const LOCAL_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\]|::1)(:\d+)?$/i;

// Last observed USER activity. The auto-lock timer in server.ts reads this.
// Background reads (the renderer's 30s/60s polls, SSE-triggered refetches)
// are GETs and must NOT count — otherwise an open window never auto-locks.
// User-driven work is a mutating request, or an explicit POST /api/activity
// ping the renderer sends (throttled) on keyboard/pointer/scroll input.
let lastActivity = Date.now();

export function getLastActivity(): number {
  return lastActivity;
}

// One-time, short-lived tickets for EventSource, which cannot send headers.
// Expired-but-unconsumed tickets are swept on every issue so the map can't
// grow without bound (a client that grabs a ticket and never connects used
// to leak its entry forever).
const sseTickets = new Map<string, number>();
const TICKET_TTL_MS = 30_000;

export function issueSseTicket(): string {
  const now = Date.now();
  if (sseTickets.size > 64) {
    for (const [t, exp] of sseTickets) {
      if (exp <= now) sseTickets.delete(t);
    }
  }
  const t = crypto.randomBytes(16).toString("hex");
  sseTickets.set(t, now + TICKET_TTL_MS);
  return t;
}

function consumeSseTicket(t: unknown): boolean {
  if (typeof t !== "string" || !t) return false;
  const exp = sseTickets.get(t);
  sseTickets.delete(t); // one-time use
  return exp !== undefined && exp > Date.now();
}

// CLI token verification is injected by the app (it needs the vault key).
// Read-only scope: secret reads only. /cli/capture creates entries, so it
// requires the pairing token (desktop session), never a CLI token.
const CLI_PATHS = new Set(["/cli/secret", "/cli/env"]);
export type CliVerifier = (presented: string) => { id: string; name: string } | null | "locked";
let cliVerifier: CliVerifier | null = null;
export function setCliVerifier(fn: CliVerifier | null) {
  cliVerifier = fn;
}

// Constant-time token comparison (RESIDUAL-4): comparing sha256 digests of
// both sides gives equal-length buffers — timingSafeEqual then leaks neither
// content nor length of the presented value.
function tokenMatches(presented: string, secret = token): boolean {
  const a = crypto.createHash("sha256").update(presented).digest();
  const b = crypto.createHash("sha256").update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

function isMutatingMethod(method: string): boolean {
  return method === "POST" || method === "PATCH" || method === "PUT" || method === "DELETE";
}

function reject(res: Response, status: number, error: string): void {
  res.status(status).json({ error });
}

export async function apiAuthMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const host = String(req.headers.host || "").trim();

  if (isHosted()) {
    let config;
    try { config = parseHostedConfig(process.env); } catch { reject(res, 403, "Forbidden"); return; }

    // Hosted mode uses an explicit normalized hostname allowlist. Never fall
    // back to loopback matching or trust forwarded Host without a trusted proxy.
    if (!config.allowedHosts.includes(normalizeHost(host))) { reject(res, 403, "Forbidden host"); return; }
    if (req.headers["sec-fetch-site"] === "cross-site") { reject(res, 403, "Cross-site requests are forbidden"); return; }

    if (isMutatingMethod(req.method)) {
      if (req.headers.origin !== config.publicOrigin) { reject(res, 403, "Forbidden origin"); return; }
      if (req.headers["sec-fetch-site"] === "cross-site") { reject(res, 403, "Cross-site requests are forbidden"); return; }
    }

    // Cloudflare Access is necessary, not sufficient. Browser-provided
    // Cf-Access-Authenticated-User-Email headers are deliberately ignored.
    const accessJwt = String(req.header("cf-access-jwt-assertion") ?? "");
    const accessOk = await verifyCloudflareAccessJwt(accessJwt, {
      teamDomain: config.teamDomain,
      accessAud: config.accessAud,
      ownerEmail: config.ownerEmail,
    });
    if (!accessOk) { reject(res, 401, "Unauthorized"); return; }

    if (req.path === "/auth/bootstrap") { reject(res, 404, "Not found"); return; }

    // SSE cannot set X-IndexArc-Token. Cloudflare Access is still required;
    // a one-time ticket can replace only the app token, never replace Access.
    if (req.path === "/events" && consumeSseTicket(req.query.ticket)) { next(); return; }

    // Require the existing app token in addition to Cloudflare Access.
    if (!tokenMatches(String(req.header("x-indexarc-token") ?? ""), config.apiToken)) { reject(res, 401, "Unauthorized"); return; }
    if (req.path === "/activity" && req.method === "POST") { lastActivity = Date.now(); res.status(204).end(); return; }
    if (isUserActivity(req)) lastActivity = Date.now();
    next();
    return;
  }

  // 1) Host allowlist — applies to everything under /api.
  if (!LOCAL_HOST_RE.test(host)) { reject(res, 403, "Forbidden host"); return; }

  // 2) No browser ever has a legitimate cross-site reason to call this API.
  const site = req.headers["sec-fetch-site"];
  if (site === "cross-site") { reject(res, 403, "Cross-site requests are forbidden"); return; }

  // 3) Health probe (used by the Electron shell before the window loads).
  if (req.path === "/ping") {
    next();
    return;
  }

  // 4) Token bootstrap for plain-browser clients (dev workflow only).
  //    Production/packaged builds never expose this: any local process can
  //    send a request without Sec-Fetch-Site, so an open bootstrap here would
  //    hand the full API token — and with it every secret — to local malware
  //    (audit finding H1). The Electron renderer receives the token via the
  //    preload IPC bridge instead. Only explicit development mode or an
  //    explicit INDEXARC_ALLOW_BOOTSTRAP=1 opens it; unset NODE_ENV fails
  //    closed (standalone `node dist/server.cjs` sets no NODE_ENV).
  if (req.path === "/auth/bootstrap") {
    const allowed =
      process.env.NODE_ENV === "development" || process.env.INDEXARC_ALLOW_BOOTSTRAP === "1";
    if (!allowed) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const sfs = req.headers["sec-fetch-site"];
    if (typeof sfs === "string" && sfs !== "same-origin" && sfs !== "same-site" && sfs !== "none") {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    res.json({ token });
    return;
  }

  // 5) SSE with a valid one-time ticket (EventSource cannot send headers).
  if (req.path === "/events" && consumeSseTicket(req.query.ticket)) {
    next();
    return;
  }

  // 6) CLI tokens (R6.1): scoped to the read-only CLI endpoints. They never
  //    unlock anything, never mint tokens, and do not count as user activity
  //    (a script must not keep the vault from auto-locking).
  const auth = String(req.header("authorization") ?? "");
  if (auth.startsWith("Bearer ")) {
    if (!CLI_PATHS.has(req.path) || !cliVerifier) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const v = cliVerifier(auth.slice(7).trim());
    if (v === "locked") {
      res.status(423).json({ error: "Vault is locked. Unlock KazVault and try again.", locked: true });
      return;
    }
    if (!v) {
      res.status(401).json({ error: "Invalid or revoked CLI token" });
      return;
    }
    (req as any).cliToken = v;
    next();
    return;
  }

  // 7) Everything else requires the pairing token.
  if (!tokenMatches(String(req.header("x-indexarc-token") ?? ""))) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (req.path === "/activity" && req.method === "POST") {
    lastActivity = Date.now();
    res.status(204).end();
    return;
  }
  if (isUserActivity(req)) lastActivity = Date.now();
  next();
}

function isUserActivity(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  // Issued automatically on every SSE (re)connect — not a user action.
  if (req.path === "/sse/ticket") return false;
  return true;
}
