import path from "path";
import fs from "fs";

export const HOSTED = "1" as const;

export function isHosted(env: NodeJS.ProcessEnv = process.env): boolean { return env.HOSTED === HOSTED; }

export interface HostedConfig {
  allowedHosts: string[];
  publicOrigin: string;
  teamDomain: string;
  accessAud: string;
  ownerEmail: string;
  apiToken: string;
}

export function normalizeHost(value: string): string {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw || raw === "*") return raw;
  // Preserve explicit numeric ports; normalize hostname case + bracketed IPv6 + optional terminal dot.
  const match = /^(\[[0-9a-f:]+\]|[^:]+)(?::(\d+))?$/i.exec(raw);
  if (!match) return raw;
  const hostname = match[1].replace(/\.$/, "");
  return match[2] ? `${hostname}:${match[2]}` : hostname;
}

export function normalizeCloudflareTeamDomain(value: string): string {
  let domain = String(value ?? "").trim().toLowerCase();
  if (!domain) return "";
  if (domain.startsWith("https://")) domain = domain.slice("https://".length);
  else if (domain.startsWith("http://")) throw new Error("CF_ACCESS_TEAM_DOMAIN must not use http://");
  domain = domain.replace(/(^|[^/])\/+$/g, "$1");
  if (!domain || domain.includes("/") || domain.includes("@") || domain.includes("?") || domain.includes("#")) throw new Error("CF_ACCESS_TEAM_DOMAIN must be a bare team domain or full https origin");
  if (!domain.endsWith(".cloudflareaccess.com")) domain += ".cloudflareaccess.com";
  if (!/^[a-z0-9.-]+\.cloudflareaccess\.com$/.test(domain)) throw new Error("CF_ACCESS_TEAM_DOMAIN is malformed");
  return domain;
}

export function parseHostedConfig(env: NodeJS.ProcessEnv = process.env): HostedConfig {
  const required = (name: string): string => {
    const value = String(env[name] ?? "").trim();
    if (!value) throw new Error(`HOSTED=1 requires ${name}`);
    return value;
  };
  const allowedHosts = required("INDEXARC_ALLOWED_HOSTS").split(",").map((host) => normalizeHost(host)).filter(Boolean);
  if (!allowedHosts.length || allowedHosts.some((host) => host === "*")) throw new Error("INDEXARC_ALLOWED_HOSTS must not contain wildcards");
  const publicOrigin = required("INDEXARC_PUBLIC_ORIGIN");
  let origin: URL;
  try { origin = new URL(publicOrigin); } catch { throw new Error("INDEXARC_PUBLIC_ORIGIN must be a valid https origin"); }
  if (origin.protocol !== "https:" || origin.origin !== publicOrigin || publicOrigin.endsWith("/") || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("INDEXARC_PUBLIC_ORIGIN must be an https origin with no trailing slash or path");
  }
  const teamDomain = normalizeCloudflareTeamDomain(required("CF_ACCESS_TEAM_DOMAIN"));
  const accessAud = required("CF_ACCESS_AUD");
  const ownerEmail = required("OWNER_EMAIL").toLowerCase();
  if (!/^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/.test(ownerEmail)) throw new Error("OWNER_EMAIL is malformed");
  const apiToken = required("INDEXARC_API_TOKEN");
  if (!/^[0-9a-fA-F]{64}$/.test(apiToken)) throw new Error("INDEXARC_API_TOKEN must be 64 hexadecimal characters");
  if (env.INDEXARC_ALLOW_BOOTSTRAP === "1") throw new Error("INDEXARC_ALLOW_BOOTSTRAP=1 is forbidden when HOSTED=1");
  if (!allowedHosts.includes(normalizeHost(origin.host))) throw new Error("INDEXARC_ALLOWED_HOSTS must include the INDEXARC_PUBLIC_ORIGIN host");
  return { allowedHosts, publicOrigin, teamDomain, accessAud, ownerEmail, apiToken };
}

export function hostedConfig(env: NodeJS.ProcessEnv = process.env): HostedConfig { return parseHostedConfig(env); }

/** Canonical base64 32-byte key check (no secret material logged). */
export function isValidSettingsKey(encoded: string | undefined): boolean {
  if (!encoded) return false;
  try {
    const key = Buffer.from(encoded, "base64");
    return key.length === 32 && key.toString("base64") === encoded.trim();
  } catch {
    return false;
  }
}

/** Load a base64 32-byte settings key from a mounted file/Docker secret. */
export function loadSettingsKeyFile(env: NodeJS.ProcessEnv = process.env): void {
  const keyFile = String(env.INDEXARC_SETTINGS_KEY_FILE ?? "").trim();
  if (!keyFile || env.INDEXARC_SETTINGS_KEY) return;
  let encoded: string;
  try { encoded = fs.readFileSync(keyFile, "utf8").trim(); }
  catch { throw new Error("INDEXARC_SETTINGS_KEY_FILE is not readable"); }
  if (!isValidSettingsKey(encoded)) throw new Error("INDEXARC_SETTINGS_KEY_FILE must contain a base64-encoded 32-byte key");
  env.INDEXARC_SETTINGS_KEY = encoded;
}

/**
 * Hosted mode must never fall back to plaintext settings keys: require a
 * valid wrap key from env or file, whichever the deployment provides.
 */
export function requireHostedSettingsKey(env: NodeJS.ProcessEnv = process.env): void {
  loadSettingsKeyFile(env);
  if (!isValidSettingsKey(String(env.INDEXARC_SETTINGS_KEY ?? "").trim())) {
    throw new Error("HOSTED=1 requires a valid INDEXARC_SETTINGS_KEY (base64-encoded 32-byte key) or INDEXARC_SETTINGS_KEY_FILE");
  }
}

export function requireEncryptedVault(store: { isEncryptionEnabled(): boolean }, env: NodeJS.ProcessEnv = process.env): void {
  if (isHosted(env) && !store.isEncryptionEnabled()) throw new Error("HOSTED=1 requires an encrypted vault");
}

export function validateHostedStartup(store: { isEncryptionEnabled(): boolean }, env: NodeJS.ProcessEnv = process.env): HostedConfig | null {
  if (!isHosted(env)) return null;
  const config = parseHostedConfig(env);
  requireHostedSettingsKey(env);
  requireEncryptedVault(store, env);
  return config;
}

export function configuredScanRoot(): string | null {
  const raw = process.env.INDEXARC_SCAN_ROOT?.trim();
  return raw ? path.resolve(raw) : null;
}

export function pathInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  if (relative === "") return true;
  if (path.isAbsolute(relative)) return false;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

/** Real-path containment check. Requested scan directories must already exist. */
export function assertInsideScanRoot(requestedPath: string, scanRoot: string | null = configuredScanRoot()): string {
  if (!scanRoot) throw new Error("INDEXARC_SCAN_ROOT is required in HOSTED=1");
  if (!requestedPath?.trim()) throw new Error("Folder path is required");
  let root: string;
  let target: string;
  try { root = fs.realpathSync(scanRoot); } catch { throw new Error("INDEXARC_SCAN_ROOT is not readable"); }
  try { target = fs.realpathSync(path.resolve(requestedPath)); } catch { throw new Error("Folder path is invalid or not accessible"); }
  if (!pathInside(root, target)) throw new Error("Folder path must stay inside INDEXARC_SCAN_ROOT");
  let stat: fs.Stats;
  try { stat = fs.statSync(target); } catch { throw new Error("Folder path is invalid or not accessible"); }
  if (!stat.isDirectory()) throw new Error("Folder path is invalid or not a directory");
  return target;
}

function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1" || url.hostname === "[::1]");
  } catch { return false; }
}

export function endpointLoopbackOrConfigured(requested: string, kind: "ollama" | "local_openai", env: NodeJS.ProcessEnv = process.env): boolean {
  const value = String(requested ?? "").trim();
  if (!value) return false;
  if (isLoopbackEndpoint(value)) return true;
  const envNames = kind === "ollama" ? ["INDEXARC_OLLAMA_BASE_URL", "OLLAMA_BASE_URL"] : ["INDEXARC_LOCAL_OPENAI_BASE_URL", "LOCAL_OPENAI_BASE_URL"];
  const configured = envNames.map((name) => env[name]).filter((candidate): candidate is string => typeof candidate === "string" && !!candidate.trim());
  const normalize = (endpoint: string) => { try { return new URL(endpoint).toString().replace(/(^|[^/])\/+$/, "$1"); } catch { return ""; } };
  const normalizedRequested = normalize(value);
  return !!normalizedRequested && configured.some((endpoint) => normalize(endpoint) === normalizedRequested);
}
