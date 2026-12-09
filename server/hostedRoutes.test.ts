import express from "express";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "./types.js";
import { foldersRoutes, fsRoutes } from "./routes/folders.js";
import { settingsRoutes } from "./routes/settings.js";
import { vaultRoutes } from "./routes/vault.js";

const savedHosted=process.env.HOSTED;
const savedScanRoot=process.env.INDEXARC_SCAN_ROOT;
let tmpDirs:string[]=[]; let servers:http.Server[]=[];
function tempDir(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),"indexarc-hosted-routes-"));tmpDirs.push(dir);return dir;}
async function request(app:express.Express,method:string,route:string,body?:unknown){ const server=app.listen(0,"127.0.0.1");servers.push(server);await new Promise<void>((resolve)=>server.once("listening",()=>resolve()));const address=server.address() as any;const response=await fetch(`http://127.0.0.1:${address.port}${route}`,{method,headers:body===undefined?{}:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});const text=await response.text();let json:any;try{json=JSON.parse(text);}catch{json=text;}return{status:response.status,body:json}; }
function appWith(router:express.Router,mount:string){const app=express();app.use(express.json());app.use(mount,router);return app;}
beforeEach(()=>{process.env.HOSTED="1";});
afterEach(async()=>{if(savedHosted===undefined)delete process.env.HOSTED;else process.env.HOSTED=savedHosted;if(savedScanRoot===undefined)delete process.env.INDEXARC_SCAN_ROOT;else process.env.INDEXARC_SCAN_ROOT=savedScanRoot;for(const server of servers){await new Promise<void>((resolve)=>server.close(()=>resolve()));}servers=[];for(const dir of tmpDirs){try{fs.rmSync(dir,{recursive:true,force:true});}catch{}}tmpDirs=[];vi.restoreAllMocks();});

describe("HOSTED=1 route restrictions",()=>{
  it("disables GET /api/fs/list",async()=>{const app=appWith(fsRoutes({} as any),"/api/fs");expect(await request(app,"GET","/api/fs/list")).toMatchObject({status:404});expect(await request(app,"GET","/api/fs/list?path=C:\\")).toMatchObject({status:404});});
  it("restricts POST /api/folders/scan to real directories inside INDEXARC_SCAN_ROOT",async()=>{const root=tempDir();const inside=path.join(root,"project");const outside=tempDir();fs.mkdirSync(inside);process.env.INDEXARC_SCAN_ROOT=root;const watchers={stop:vi.fn(),start:vi.fn(),isWatching:()=>false};const store={listWatchedFolders:()=>[],upsertWatchedFolder:vi.fn(),getSettings:()=>({})};const app=appWith(foldersRoutes({store,watchers} as any),"/api/folders");expect(await request(app,"POST","/api/folders/scan",{path:outside})).toMatchObject({status:400});expect(await request(app,"POST","/api/folders/scan",{path:path.join(root,"..","escape")})).toMatchObject({status:400});expect(await request(app,"POST","/api/folders/scan",{path:path.join(root,"missing")})).toMatchObject({status:400});});
  it("blocks POST /api/vault/remove-password",async()=>{const removePassword=vi.fn();const app=appWith(vaultRoutes({store:{removePassword},audit:{log:vi.fn()}} as any),"/api/vault");expect(await request(app,"POST","/api/vault/remove-password",{password:"x"})).toMatchObject({status:403});expect(removePassword).not.toHaveBeenCalled();});
  it("locks hosted AI endpoint re-pointing + permits loopback/configured env endpoints",async()=>{ const saveSettings=vi.fn(()=>({...DEFAULT_SETTINGS}));const store={getSettings:()=>({...DEFAULT_SETTINGS}),saveSettings,isLocked:()=>false};const app=appWith(settingsRoutes({store,audit:{log:vi.fn()}} as any),"/api");for(const k of ["ollama_base_url","local_openai_base_url"]){for(const endpoint of ["http://169.254.169.254/latest","http://metadata.google.internal","http://evil.example.com","https://api.openai.com","file:///etc/passwd","", "http://localhost.evil.example"]){const result=await request(app,"POST","/api/settings",{[k]:endpoint});expect(result.status,`${k}=${endpoint}`).toBe(400);}}expect(saveSettings).not.toHaveBeenCalled();});
  it("allows loopback + matching configured environment endpoint",async()=>{const saveSettings=vi.fn(()=>({...DEFAULT_SETTINGS}));const store={getSettings:()=>({...DEFAULT_SETTINGS}),saveSettings,isLocked:()=>false};const app=appWith(settingsRoutes({store,audit:{log:vi.fn()}} as any),"/api");expect(await request(app,"POST","/api/settings",{ollama_base_url:"http://127.0.0.1:11434"})).toMatchObject({status:200});expect(saveSettings).toHaveBeenCalled();});
});
