// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(()=>{ vi.restoreAllMocks(); });

describe("remote X-IndexArc-Token flow",()=>{
  it("setApiToken keeps token in module memory + clearApiToken removes it + localStorage stays empty",async()=>{
    (window as any).fetch=vi.fn(async()=>new Response("",{status:401}));
    const { clearApiToken, loadApiToken, setApiToken }=await import("./apiAuth");
    clearApiToken(); setApiToken("a".repeat(64)); expect(await loadApiToken()).toBe("a".repeat(64)); expect(window.localStorage?.length ?? 0).toBe(0); clearApiToken(); setApiToken(""); expect(await loadApiToken()).not.toBe("a".repeat(64));
  });
});
