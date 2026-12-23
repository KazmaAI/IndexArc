import crypto from "crypto";

export interface CloudflareAccessConfig { teamDomain: string; accessAud: string; ownerEmail: string; }

interface Jwk { kid?: string; kty?: string; alg?: string; use?: string; n?: string; e?: string; [key: string]: unknown; }
interface Jwks { keys?: Jwk[]; }
interface CacheEntry { keys: Map<string, crypto.KeyObject>; fetchedAt: number; url: string; }

const JWKS_CACHE_MS = 60_000;
const FETCH_TIMEOUT_MS = 5_000;
const CLOCK_SKEW_SECONDS = 30;
/** Minimum interval between forced (unknown-kid) refreshes. */
const FORCED_REFRESH_MIN_MS = 60_000;
/** How long an unknown kid stays negatively cached after a forced refresh. */
const UNKNOWN_KID_TTL_MS = 60_000;
let cache: CacheEntry | null = null;
let refreshInFlight: Promise<Map<string, crypto.KeyObject>> | null = null;
let lastForcedRefreshAt = 0;
const unknownKids = new Map<string, number>();

export function clearCloudflareAccessCache(): void {
  cache = null;
  refreshInFlight = null;
  lastForcedRefreshAt = 0;
  unknownKids.clear();
}

function b64url(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid base64url");
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function jwtParts(jwt: string): { header: any; payload: any; signature: Buffer; signedContent: string } {
  const parts = String(jwt ?? "").split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) throw new Error("malformed JWT");
  const header = JSON.parse(b64url(parts[0]).toString("utf8"));
  const payload = JSON.parse(b64url(parts[1]).toString("utf8"));
  return { header, payload, signature: b64url(parts[2]), signedContent: `${parts[0]}.${parts[1]}` };
}

async function fetchJwks(url: string): Promise<Map<string, crypto.KeyObject>> {
  const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
  if (!response.ok) throw new Error("JWKS unavailable");
  const body = await response.json() as Jwks;
  const keys = new Map<string, crypto.KeyObject>();
  for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
    if (jwk.kty !== "RSA" || !jwk.kid || jwk.alg && jwk.alg !== "RS256" || jwk.use && jwk.use !== "sig" || !jwk.n || !jwk.e) continue;
    try { keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: "jwk" })); } catch { /* ignore malformed key */ }
  }
  cache = { keys, fetchedAt: Date.now(), url };
  return keys;
}

async function refreshJwks(url: string, force = false): Promise<Map<string, crypto.KeyObject>> {
  const now = Date.now();
  if (!force && cache?.url === url && now - cache.fetchedAt < JWKS_CACHE_MS) return cache.keys;
  if (force && cache?.url === url && now - lastForcedRefreshAt < FORCED_REFRESH_MIN_MS) return cache.keys;
  // Single-flight: concurrent callers share one outbound fetch.
  refreshInFlight ??= fetchJwks(url).finally(() => { refreshInFlight = null; });
  if (force) lastForcedRefreshAt = now;
  return refreshInFlight;
}

async function keyForKid(url: string, kid: string): Promise<crypto.KeyObject | null> {
  let keys = await refreshJwks(url);
  let key = keys.get(kid);
  if (key) {
    unknownKids.delete(kid);
    return key;
  }
  const missedAt = unknownKids.get(kid);
  if (missedAt && Date.now() - missedAt < UNKNOWN_KID_TTL_MS) return null;
  keys = await refreshJwks(url, true); // key rotation / unknown kid → refetch (damped)
  key = keys.get(kid);
  if (!key) {
    // Bounded: a stream of made-up kids must not grow this map without limit.
    if (unknownKids.size >= 256) {
      const now = Date.now();
      for (const [k, at] of unknownKids) if (now - at >= UNKNOWN_KID_TTL_MS) unknownKids.delete(k);
      if (unknownKids.size >= 256) unknownKids.delete(unknownKids.keys().next().value as string);
    }
    unknownKids.set(kid, Date.now());
  } else unknownKids.delete(kid);
  return key ?? null;
}

function audMatches(actual: unknown, expected: string): boolean { return Array.isArray(actual) ? actual.some((value) => value === expected) : actual === expected; }

export async function verifyCloudflareAccessJwt(jwt: string, config: CloudflareAccessConfig, nowSeconds = Math.floor(Date.now() / 1000)): Promise<boolean> {
  try {
    if (!jwt || !config.teamDomain || !config.accessAud || !config.ownerEmail) return false;
    const { header, payload, signature, signedContent } = jwtParts(jwt);
    if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) return false;
    const issuer = `https://${config.teamDomain}`;
    const jwksUrl = `${issuer}/cdn-cgi/access/certs`;
    if (payload.iss !== issuer || !audMatches(payload.aud, config.accessAud)) return false;
    if (typeof payload.email !== "string" || payload.email.toLowerCase() !== config.ownerEmail.toLowerCase()) return false;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp + CLOCK_SKEW_SECONDS < nowSeconds) return false;
    if (payload.nbf !== undefined && (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || payload.nbf - CLOCK_SKEW_SECONDS > nowSeconds)) return false;
    if (payload.iat !== undefined && (typeof payload.iat !== "number" || !Number.isFinite(payload.iat) || payload.iat - CLOCK_SKEW_SECONDS > nowSeconds)) return false;
    const key = await keyForKid(jwksUrl, header.kid);
    if (!key) return false;
    return crypto.verify("RSA-SHA256", Buffer.from(signedContent, "utf8"), key, signature);
  } catch { return false; }
}
