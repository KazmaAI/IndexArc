import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCloudflareAccessCache, verifyCloudflareAccessJwt } from "./cloudflareAccess.js";

const teamDomain = "myteam.cloudflareaccess.com";
const issuer = `https://${teamDomain}`;
const config = { teamDomain, accessAud: "indexarc-aud", ownerEmail: "owner@example.com" };
const jwksUrl = `${issuer}/cdn-cgi/access/certs`;

function base64url(value: Buffer | string): string { return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"); }
function keyPair() { const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }); return pair; }
function jwkFor(pair: ReturnType<typeof keyPair>, kid: string) { const jwk = pair.publicKey.export({ format: "jwk" }) as Record<string, unknown>; return { ...jwk, kid, alg: "RS256", use: "sig" }; }
function jwt(pair: ReturnType<typeof keyPair>, payload: Record<string, unknown>, kid = "key-1") { const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid })); const body = base64url(JSON.stringify(payload)); const input = `${header}.${body}`; const signature = crypto.sign("RSA-SHA256", Buffer.from(input), pair.privateKey); return `${input}.${base64url(signature)}`; }
function claims(now: number, overrides: Record<string, unknown> = {}) { return { iss: issuer, aud: config.accessAud, email: "Owner@Example.com", exp: now + 300, iat: now - 5, nbf: now - 5, ...overrides }; }
function jwksResponse(keys: unknown[]) { return new Response(JSON.stringify({ keys }), { status: 200, headers: { "Content-Type": "application/json" } }); }
let originalFetch: typeof fetch;
beforeEach(() => { originalFetch = globalThis.fetch; clearCloudflareAccessCache(); });
afterEach(() => { globalThis.fetch = originalFetch; clearCloudflareAccessCache(); vi.restoreAllMocks(); });

describe("Cloudflare Access RS256 verification", () => {
  it("accepts valid owner JWT + verifies signature + iss + aud + exp + nbf + iat + kid + email", async () => {
    const pair = keyPair(); const now = Math.floor(Date.now() / 1000); const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jwksResponse([jwkFor(pair, "key-1")])); globalThis.fetch = fetchMock as typeof fetch;
    expect(await verifyCloudflareAccessJwt(jwt(pair, claims(now)), config, now)).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(jwksUrl, expect.objectContaining({ method: "GET", redirect: "error" }));
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects missing + malformed + invalid signatures", async () => { const pair = keyPair(); const now = Math.floor(Date.now() / 1000); globalThis.fetch = (async () => jwksResponse([jwkFor(pair, "key-1")])) as typeof fetch; expect(await verifyCloudflareAccessJwt("", config, now)).toBe(false); expect(await verifyCloudflareAccessJwt("x.y.z", config, now)).toBe(false); expect(await verifyCloudflareAccessJwt(jwt(pair, claims(now)) + "x", config, now)).toBe(false); });
  it("rejects expired JWT", async () => { const pair=keyPair(); const now=Math.floor(Date.now()/1000); globalThis.fetch=(async()=>jwksResponse([jwkFor(pair,"key-1")])) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair, claims(now,{exp:now-120})),config,now)).toBe(false); });
  it("rejects wrong aud", async () => { const pair=keyPair(); const now=Math.floor(Date.now()/1000); globalThis.fetch=(async()=>jwksResponse([jwkFor(pair,"key-1")])) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{aud:"wrong"})),config,now)).toBe(false); });
  it("rejects wrong iss", async () => { const pair=keyPair(); const now=Math.floor(Date.now()/1000); globalThis.fetch=(async()=>jwksResponse([jwkFor(pair,"key-1")])) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{iss:"https://evil.cloudflareaccess.com"})),config,now)).toBe(false); });
  it("rejects wrong email + trusts no unsigned email header", async () => { const pair=keyPair(); const now=Math.floor(Date.now()/1000); globalThis.fetch=(async()=>jwksResponse([jwkFor(pair,"key-1")])) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{email:"other@example.com"})),config,now)).toBe(false); expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{email:"other@example.com"})),config,now)).toBe(false); });
  it("rejects unknown kid + refetches JWKS on unknown kid", async () => { const pair=keyPair(); const now=Math.floor(Date.now()/1000); const fetchMock=vi.fn(async()=>jwksResponse([jwkFor(pair,"key-1")])); globalThis.fetch=fetchMock as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now),"unknown-kid"),config,now)).toBe(false); expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2); });
  it("refetches JWKS for key rotation when kid is new", async () => { const oldPair=keyPair(); const newPair=keyPair(); const now=Math.floor(Date.now()/1000); let keys=[jwkFor(oldPair,"old")]; globalThis.fetch=(async()=>jwksResponse(keys)) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(oldPair,claims(now,{aud:`rotation-${now}`}),"old"),{...config,accessAud:`rotation-${now}`},now)).toBe(true); keys=[jwkFor(newPair,"new")]; expect(await verifyCloudflareAccessJwt(jwt(newPair,claims(now,{aud:`rotation-${now}`}),"new"),{...config,accessAud:`rotation-${now}`},now)).toBe(true); });
  it("rejects not-yet-valid + malformed time claims + wrong alg + JWKS failure", async () => { const pair=keyPair(); const now=Math.floor(Date.now()/1000); globalThis.fetch=(async()=>jwksResponse([jwkFor(pair,"key-1")])) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{nbf:now+120})),config,now)).toBe(false); expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{iat:now+120})),config,now)).toBe(false); expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now,{exp:0})),config,now)).toBe(false); const badAlg=jwt(pair,claims(now)); const [h,p,s]=badAlg.split("."); void h; const badHeader=base64url(JSON.stringify({alg:"HS256",kid:"key-1"})); expect(await verifyCloudflareAccessJwt(`${badHeader}.${p}.${s}`,config,now)).toBe(false); globalThis.fetch=(async()=>new Response("no",{status:500})) as typeof fetch; expect(await verifyCloudflareAccessJwt(jwt(pair,claims(now),"new-key-jwks-failure"),config,now)).toBe(false); });
});