// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyVaultReference } from "../ScratchpadTab";

const actualSecret = "actual-secret-value";
let clipboardCopy: ReturnType<typeof vi.fn>;

function respond(status: number, body: unknown = {}) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })));
}

beforeClipboard();
function beforeClipboard() { clipboardCopy = vi.fn(async () => true); }
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); delete window.electronAPI; });

describe("copyVaultReference", () => {
  it("resolves one matching secret on demand + copies sensitive value without returning/caching it in note state", async () => {
    beforeClipboard(); (window as any).electronAPI = { copyText: clipboardCopy };
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ value: actualSecret, name: "OPENAI_KEY" }) }));
    vi.stubGlobal("fetch", fetchMock);
    const statuses: string[] = [];
    await copyVaultReference("OPENAI_KEY", (message) => statuses.push(message));
    expect(fetchMock).toHaveBeenCalledWith("/api/cli/secret?name=OPENAI_KEY");
    expect(clipboardCopy).toHaveBeenCalledWith(actualSecret, expect.any(Number), undefined);
    expect(statuses.join("\n")).not.toContain(actualSecret); expect(statuses.join("\n")).toContain("Copied OPENAI_KEY");
    const requestBody = (fetchMock.mock.calls[0] as unknown[])[1]; expect(requestBody).toBeUndefined();
  });

  it("reports locked + duplicate + missing + network + clipboard failures cleanly", async () => {
    beforeClipboard(); (window as any).electronAPI = { copyText: clipboardCopy };
    const statuses: string[] = [];
    respond(423); await copyVaultReference("KEY", (m) => statuses.push(m)); expect(statuses.at(-1)).toContain("locked");
    respond(409); await copyVaultReference("KEY", (m) => statuses.push(m)); expect(statuses.at(-1)).toContain("Duplicate");
    respond(404); await copyVaultReference("KEY", (m) => statuses.push(m)); expect(statuses.at(-1)).toContain("No matching secret");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network"); })); await copyVaultReference("KEY", (m) => statuses.push(m)); expect(statuses.at(-1)).toContain("Could not reach");
    respond(200, { value: actualSecret }); clipboardCopy.mockResolvedValueOnce(false); await copyVaultReference("KEY", (m) => statuses.push(m)); expect(statuses.at(-1)).toContain("Clipboard copy failed");
    expect(statuses.join("\n")).not.toContain(actualSecret);
  });
});
