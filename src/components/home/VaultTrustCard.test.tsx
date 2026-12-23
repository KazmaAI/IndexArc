// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { VaultTrustCard } from "./VaultTrustCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("VaultTrustCard", () => {
  it("shows cipher, lock, and snapshot count, and reports a checked copy", async () => {
    const fetchMock = vi.fn(async () => ({ json: async () => ({ ok: true, reason: "copied" }) }));
    vi.stubGlobal("fetch", fetchMock);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <VaultTrustCard
          encrypted
          settings={{ auto_lock_minutes: 5 } as never}
          health={{ overall: "healthy", ok: true, backups: { count: 2, dir: "" }, emergency: { count: 3 } }}
          t={(key) => key}
        />,
      );
    });
    expect(host.textContent).toContain("trust_cipher");
    expect(host.textContent).toContain("trust_lock 5m");
    expect(host.textContent).toContain("3");
    const button = host.querySelector("button");
    await act(async () => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/emergency/verify", expect.objectContaining({ method: "POST" }));
    expect(host.textContent).toContain("trust_verify_ok");
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});
