// Client side of the API pairing-token scheme (see server/auth.ts).
//
// installApiAuth() wraps window.fetch once, at startup, so every existing
// fetch("/api/...") call transparently carries the X-IndexArc-Token header.
// The token comes from the Electron preload bridge when available, from
// GET /api/auth/bootstrap on a local browser, or from a one-time remote-browser
// prompt (also available through setApiToken). The token lives in module memory
// only — never in localStorage, never in URLs.

const TOKEN_HEADER = "X-IndexArc-Token";

let cachedToken: string | null = null;
/** The acquisition in progress, if any. Cleared when it settles. */
let inFlight: Promise<string | null> | null = null;
const origFetch: typeof window.fetch = window.fetch.bind(window);

/** Provide a remote server's X-IndexArc-Token; kept in module memory only. */
export function setApiToken(token: string): void {
  cachedToken = token.trim() || null;
  promptCancelled = false;
}

export function clearApiToken(): void {
  cachedToken = null;
}

function isRemoteBrowserSession(): boolean {
  if (window.electronAPI) return false;
  const hostname = window.location.hostname.toLowerCase();
  return hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1" && hostname !== "[::1]";
}

/** Latch set when the user cancels the remote prompt; reset by setApiToken. */
let promptCancelled = false;

/**
 * `force` re-acquires after a 401. `stale` is the token that was rejected: if
 * another request has already replaced it, that newer token is returned and
 * no second acquisition (or prompt) runs.
 */
export function loadApiToken(force = false, stale?: string | null): Promise<string | null> {
  if (cachedToken && (!force || (stale !== undefined && cachedToken !== stale))) return Promise.resolve(cachedToken);
  if (inFlight) return inFlight;
  // A finished load used to stay cached as a settled promise, so a forced
  // refresh returned the rejected token forever.
  if (force) cachedToken = null;
  const run = (async () => {
    try {
      const ea = window.electronAPI;
      if (ea && typeof ea.getApiToken === "function") {
        const t = await ea.getApiToken();
        if (t) {
          cachedToken = t;
          return t;
        }
      }
      if (!isRemoteBrowserSession()) {
        const res = await origFetch("/api/auth/bootstrap", { credentials: "same-origin" });
        if (res.ok) {
          const j = (await res.json()) as { token?: string };
          if (j && j.token) {
            cachedToken = j.token;
            return j.token;
          }
        }
      }
    } catch {
      // Server unreachable or not yet up; retried on the next request.
    }

    if (isRemoteBrowserSession() && typeof window.prompt === "function" && !promptCancelled) {
      const entered = window.prompt("Enter this IndexArc server's X-IndexArc-Token. It is kept in browser memory only for this session.");
      if (entered?.trim()) {
        setApiToken(entered);
        return cachedToken;
      }
      // Latch: cancelling must not re-prompt on every following request.
      promptCancelled = true;
    }
    return null;
  })();
  inFlight = run;
  void run.finally(() => {
    if (inFlight === run) inFlight = null;
  });
  return run;
}

// EventSource cannot send headers — exchange the token for a one-time ticket.
export async function fetchSseTicket(): Promise<string | null> {
  const token = await loadApiToken();
  if (!token) return null;
  try {
    const res = await origFetch("/api/sse/ticket", {
      method: "POST",
      headers: { [TOKEN_HEADER]: token },
    });
    if (res.ok) {
      const j = (await res.json()) as { ticket?: string };
      if (j && j.ticket) return j.ticket;
    }
  } catch {
    // fall through
  }
  return null;
}

function isApiUrl(url: string): boolean {
  if (url.startsWith("/api/")) return true;
  if (url.startsWith(`${window.location.origin}/api/`)) return true;
  return false;
}

export function installApiAuth(): void {
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!isApiUrl(raw) || raw.includes("/api/auth/bootstrap")) {
      return origFetch(input, init);
    }
    const token = await loadApiToken();
    const headers = new Headers(init?.headers);
    if (token) headers.set(TOKEN_HEADER, token);
    const resp = await origFetch(input, { ...init, headers });
    if (resp.status === 401) {
      // Token rotated (server restarted) — re-acquire once and retry.
      const fresh = await loadApiToken(true, token);
      if (fresh && fresh !== token) {
        headers.set(TOKEN_HEADER, fresh);
        return origFetch(input, { ...init, headers });
      }
    }
    return resp;
  }) as typeof window.fetch;
}
