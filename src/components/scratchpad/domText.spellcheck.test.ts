// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectMisspellRects } from "./domText";

let originalGetClientRects: unknown;

afterEach(()=>{ if(originalGetClientRects) (Range.prototype as any).getClientRects=originalGetClientRects; document.body.replaceChildren(); vi.restoreAllMocks(); });

function box(left:number,top:number,width=30,height=10){ return { left,top,right:left+width,bottom:top+height,width,height,x:left,y:top,toJSON(){return{};} }; }

function setup(html:string){ const editor=document.createElement("div");editor.innerHTML=html;document.body.appendChild(editor);return editor; }

describe("collectMisspellRects",()=>{
  it("matches misspelled words without requiring exact casing + never measures spaces + returns overlay-relative coordinates",()=>{
    const editor=setup("<p>wrold correct WROLD</p>");const origin=document.createElement("div");document.body.appendChild(origin);
    editor.getBoundingClientRect=()=>box(10,10,200,100) as DOMRect;origin.getBoundingClientRect=()=>box(5,5,200,100) as DOMRect;
    const measured:string[]=[];originalGetClientRects=(Range.prototype as any).getClientRects;
    (Range.prototype as any).getClientRects=function(){measured.push(this.toString());return [box(12,12,24,10)];};
    const rects=collectMisspellRects(editor,new Set(["Wrold"]),origin);
    expect(measured.length).toBe(2);expect(measured).not.toContain("correct");expect(measured).not.toContain(" ");expect(measured).not.toContain("");
    expect(rects).toHaveLength(2);for(const rect of rects){expect(rect.left).toBe(7);expect(rect.top).toBe(7);expect(rect.width).toBe(24);}
  });
});
