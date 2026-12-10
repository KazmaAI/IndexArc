import fs from "fs";
import os from "os";
import path from "path";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiAuthMiddleware } from "./auth.js";
import { verifyCloudflareAccessJwt } from "./cloudflareAccess.js";
import { createApp } from "./app.js";
import { ensurePortableLayout } from "./paths.js";
import type { VaultStore } from "./store.js";

vi.mock("./cloudflareAccess.js", () => ({ verifyCloudflareAccessJwt: vi.fn(async () => true) }));

const verifyMock = vi.mocked(verifyCloudflareAccessJwt);
const token = "a".repeat(64);
const hostedEnv = {
  HOSTED: "1",
  INDEXARC_ALLOWED_HOSTS: "vault.example.com",
  INDEXARC_PUBLIC_ORIGIN: "https://vault.example.com",
  CF_ACCESS_TEAM_DOMAIN: "myteam",
  CF_ACCESS_AUD: "indexarc-aud",
  OWNER_EMAIL: "owner@example.com",
  INDEXARC_API_TOKEN: token,
  INDEXARC_ALLOW_BOOTSTRAP: "0",
  INDEXARC_SETTINGS_KEY: Buffer.alloc(32, 7).toString("base64"),
};
const saved = Object.fromEntries(Object.keys(hostedEnv).map((key) => [key, process.env[key]]));
const extraSaved = { TRUSTED_PROXY_IPS: process.env.TRUSTED_PROXY_IPS };
let tmpDirs: string[] = [];

function tempDir(): string { const dir=fs.mkdtempSync(path.join(os.tmpdir(),"indexarc-hosted-app-")); tmpDirs.push(dir); return dir; }

beforeEach(() => { for (const [key,value] of Object.entries(hostedEnv)) process.env[key]=value; verifyMock.mockReset(); verifyMock.mockResolvedValue(true); });
afterEach(() => { for (const key of Object.keys(hostedEnv)) { const value=(saved as Record<string,string|undefined>)[key]; if(value===undefined) delete process.env[key]; else process.env[key]=value; } const trusted=extraSaved.TRUSTED_PROXY_IPS; if(trusted===undefined) delete process.env.TRUSTED_PROXY_IPS; else process.env.TRUSTED_PROXY_IPS=trusted; for(const dir of tmpDirs){try{fs.rmSync(dir,{recursive:true,force:true});}catch{}} tmpDirs=[]; vi.restoreAllMocks(); });

function invoke(overrides: Record<string, unknown> = {}) {
  const headers: Record<string,string> = { host:"vault.example.com", "x-indexarc-token":token, "cf-access-jwt-assertion":"valid-access-jwt", ...((overrides.headers as Record<string,string>) || {}) };
  const req = { method:"GET", path:"/ping", query:{}, ...overrides, headers, header(name:string){ return headers[name.toLowerCase()]; } } as unknown as Request;
  let statusCode=200; let body: unknown; let called=false;
  const res = { status(code:number){ statusCode=code; return res; }, json(payload:unknown){ body=payload; return res; } } as unknown as Response;
  return apiAuthMiddleware(req,res,()=>{called=true;}).then(()=>({called,statusCode,body}));
}

describe("HOSTED=1 authentication + request hardening", () => {
  it("accepts valid Cloudflare Access + app token + normalized Host", async () => { expect(await invoke({ headers:{ host:"VAULT.EXAMPLE.COM." } })).toMatchObject({ called:true }); expect(verifyMock).toHaveBeenCalledWith("valid-access-jwt",{teamDomain:"myteam.cloudflareaccess.com",accessAud:"indexarc-aud",ownerEmail:"owner@example.com"}); });
  it("rejects wrong Host + does not fall back to loopback in HOSTED=1", async () => { expect(await invoke({ headers:{ host:"vault.example.com.evil.test" } })).toMatchObject({ called:false,statusCode:403 }); expect(await invoke({ headers:{ host:"127.0.0.1" } })).toMatchObject({ called:false,statusCode:403 }); expect(await invoke({ headers:{ host:"vault.example.com:443" } })).toMatchObject({ called:false,statusCode:403 }); });
  it("rejects invalid + expired + wrong Cloudflare JWT + unsigned email headers", async () => { verifyMock.mockResolvedValue(false); expect(await invoke()).toMatchObject({called:false,statusCode:401}); expect(await invoke({ headers:{ "cf-access-jwt-assertion":"expired" } })).toMatchObject({called:false,statusCode:401}); verifyMock.mockImplementation(async(jwt)=>jwt==="valid-access-jwt"); expect(await invoke({ headers:{ "cf-access-jwt-assertion":"", "cf-access-authenticated-user-email":"owner@example.com" } })).toMatchObject({called:false,statusCode:401}); });
  it("rejects wrong-aud + wrong-iss + wrong-email JWT results + invalid app token", async () => { for(const claims of ["wrong-aud","wrong-iss","wrong-email"]){ verifyMock.mockResolvedValueOnce(false); expect(await invoke({ headers:{ "cf-access-jwt-assertion":claims } })).toMatchObject({called:false,statusCode:401}); } expect(await invoke({ headers:{ "x-indexarc-token":"" } })).toMatchObject({called:false,statusCode:401}); expect(await invoke({ headers:{ "x-indexarc-token":"b".repeat(64) } })).toMatchObject({called:false,statusCode:401}); });
  it("requires BOTH Cloudflare Access + X-IndexArc-Token", async () => { verifyMock.mockImplementation(async(jwt)=>jwt==="valid-access-jwt"); expect(await invoke({ headers:{ "cf-access-jwt-assertion":"" } })).toMatchObject({called:false}); verifyMock.mockResolvedValue(false); expect(await invoke()).toMatchObject({called:false}); verifyMock.mockResolvedValue(true); expect(await invoke()).toMatchObject({called:true}); });
  it("requires Origin === INDEXARC_PUBLIC_ORIGIN + rejects cross-site for POST/PATCH/PUT/DELETE", async () => { for(const method of ["POST","PATCH","PUT","DELETE"]){ expect(await invoke({ method, headers:{ origin:"https://vault.example.com" } })).toMatchObject({called:true}); expect(await invoke({ method, headers:{ origin:"https://vault.example.com/" } })).toMatchObject({called:false,statusCode:403}); expect(await invoke({ method, headers:{ origin:"https://evil.example.com" } })).toMatchObject({called:false,statusCode:403}); expect(await invoke({ method, headers:{ origin:"https://vault.example.com" } })).toMatchObject({called:true}); expect(await invoke({ method, headers:{ origin:"https://vault.example.com","sec-fetch-site":"cross-site" } })).toMatchObject({called:false,statusCode:403}); } });
  it("rejects cross-site reads + auth bootstrap + bootstrap injection + malformed config fail closed", async () => { expect(await invoke({ headers:{ "sec-fetch-site":"cross-site" } })).toMatchObject({called:false,statusCode:403}); expect(await invoke({ path:"/auth/bootstrap" })).toMatchObject({called:false,statusCode:404}); process.env.INDEXARC_ALLOW_BOOTSTRAP="1"; expect(await invoke()).toMatchObject({called:false,statusCode:403}); process.env.INDEXARC_ALLOW_BOOTSTRAP="0"; delete process.env.CF_ACCESS_AUD; expect(await invoke()).toMatchObject({called:false,statusCode:403}); });

  it("preserves local loopback host checks when HOSTED is not enabled", async () => { process.env.HOSTED="0"; expect(await invoke({ headers:{ host:"127.0.0.1", "x-indexarc-token":"", "cf-access-jwt-assertion":"" } ,path:"/ping"})).toMatchObject({called:true}); expect(await invoke({ headers:{ host:"evil.example" } })).toMatchObject({called:false,statusCode:403}); });
});

function fakeStore(encrypted=true): VaultStore { return { isEncryptionEnabled:()=>encrypted, isLocked:()=>false, getSettings:()=>({}), cliDigester:()=>null } as unknown as VaultStore; }
function appDeps(store=fakeStore()) { const dir=tempDir(); return { paths:ensurePortableLayout(dir),store,audit:{log(){}} as any,watchers:{} as any }; }

describe("HOSTED=1 app security", () => {
  it("adds security headers + safely configures trust proxy only when TRUSTED_PROXY_IPS is set", async () => { let deps=appDeps(); let app=createApp(deps).app; expect(app.get("trust proxy")).toBe(false); const server=app.listen(0,"127.0.0.1"); await new Promise<void>((resolve)=>{ if(server.listening) resolve(); else server.once("listening",()=>resolve()); }); const port=(server.address() as any).port; const response=await fetch(`http://127.0.0.1:${port}/`); expect(response.headers.get("strict-transport-security")).toContain("max-age="); expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin"); expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin"); await new Promise<void>((resolve)=>server.close(()=>resolve())); process.env.TRUSTED_PROXY_IPS="172.18.0.2, 172.18.0.3"; deps=appDeps(); app=createApp(deps).app; expect(app.get("trust proxy")).toEqual(["172.18.0.2","172.18.0.3"]); }, 15000);
  it("fails closed on unencrypted vault + invalid configuration", () => { expect(()=>createApp(appDeps(fakeStore(false)))).toThrow(/encrypted/i); const env=process.env.INDEXARC_PUBLIC_ORIGIN; process.env.INDEXARC_PUBLIC_ORIGIN="http://vault.example.com"; expect(()=>createApp(appDeps())).toThrow(); if(env===undefined) delete process.env.INDEXARC_PUBLIC_ORIGIN; else process.env.INDEXARC_PUBLIC_ORIGIN=env; });
});
