import { describe, expect, it, vi } from "vitest";
import { throttle } from "./routes/throttle.js";

function response() { const res: any = { statusCode: 200 }; res.status = vi.fn((code: number) => { res.statusCode = code; return res; }); res.json = vi.fn(); return res; }

describe("scoped rate limiting", () => {
  it("returns 429 without sharing secret-verify counts with master-password attempts", () => {
    const req = { ip: `scope-test-${Date.now()}` };
    expect(throttle(req, response(), { max: 1, scope: "secret-verify" })).not.toBeNull();
    const limited = response(); expect(throttle(req, limited, { max: 1, scope: "secret-verify" })).toBeNull(); expect(limited.status).toHaveBeenCalledWith(429);
    expect(throttle(req, response(), { max: 1 })).not.toBeNull(); // unlock/oracle scope untouched
    expect(throttle(req, response(), { max: 1, scope: "other" })).not.toBeNull();
  });
});
