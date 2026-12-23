// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("remote token prompt latch", () => {
  it("cancelled prompt is not shown again on later loads, and setApiToken resets the latch", async () => {
    // jsdom hostname is localhost by default; simulate a remote origin.
    Object.defineProperty(window, "location", {
      value: new URL("https://index.example.com/"),
      writable: true,
    });
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    const { clearApiToken, loadApiToken, setApiToken } = await import("./apiAuth");
    clearApiToken();
    setApiToken("");

    expect(await loadApiToken()).toBeNull();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(await loadApiToken()).toBeNull();
    expect(prompt).toHaveBeenCalledTimes(1);

    // Entering a token manually resets the latch for future prompts.
    setApiToken("b".repeat(64));
    expect(await loadApiToken()).toBe("b".repeat(64));
    clearApiToken();
    prompt.mockReturnValue("c".repeat(64));
    expect(await loadApiToken()).toBe("c".repeat(64));
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it("concurrent forced refreshes share one in-flight promise", async () => {
    const { clearApiToken, loadApiToken } = await import("./apiAuth");
    clearApiToken();
    const a = loadApiToken(true);
    const b = loadApiToken(true);
    expect(a).toBe(b);
    await a;
  });

  it("a 401 after a successful load re-acquires the token and retries with it", async () => {
    Object.defineProperty(window, "location", { value: new URL("http://localhost/"), writable: true });
    const tokens = ["old-token", "new-token"];
    const seen: (string | null)[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/auth/bootstrap")) return new Response(JSON.stringify({ token: tokens.shift() }), { status: 200 });
      const sent = new Headers(init?.headers).get("X-IndexArc-Token");
      seen.push(sent);
      return new Response("{}", { status: sent === "new-token" ? 200 : 401 });
    });
    window.fetch = fetchMock as unknown as typeof window.fetch;
    vi.resetModules();
    const { installApiAuth, loadApiToken } = await import("./apiAuth");
    expect(await loadApiToken()).toBe("old-token");
    installApiAuth();

    // Two requests fail together: one refresh, and both retry with the new token.
    const [r1, r2] = await Promise.all([window.fetch("/api/entries"), window.fetch("/api/settings")]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(seen).toEqual(["old-token", "old-token", "new-token", "new-token"]);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("bootstrap")).length).toBe(2);
  });
});
