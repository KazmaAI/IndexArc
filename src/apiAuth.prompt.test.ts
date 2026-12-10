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
});
