// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HealthModal } from "./HealthModal";

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(async () => { if (root) await act(async () => root!.unmount()); host?.remove(); root=null; host=null; vi.restoreAllMocks(); });

describe("HealthModal hooks", () => {
  it("can transition from closed to open without rendering more hooks than previously", async () => {
    (window as any).fetch=vi.fn(async()=>({ok:true,json:async()=>({ok:true,overall:"healthy",checks:[]})}));
    host=document.createElement("div");document.body.appendChild(host);root=createRoot(host);
    const render=async(isOpen:boolean)=>act(async()=>{root!.render(<HealthModal isOpen={isOpen} onClose={()=>{}} settings={null} onGoEmergency={()=>{}} />);});
    await render(false); expect(host.querySelector('[role="dialog"]')).toBeNull(); await render(true); expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
