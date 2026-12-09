import { spawn } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";

const token = `iax_${"a".repeat(43)}`;
let tmpDir = "";
let server: net.Server | null = null;
let pipePath = "";

afterEach(async () => { if (server) await new Promise<void>((resolve) => server!.close(() => resolve())); server = null; if (tmpDir) try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

async function runPipedStatus(status: number, body: unknown = { error: status === 400 ? "name or id required" : "denied" }) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-cli-pipe-status-"));
  pipePath = process.platform === "win32" ? `\\\\.\\pipe\\indexarc-test-${process.pid}-${Date.now()}` : path.join(tmpDir, "cli.sock");
  let received: any;
  server = net.createServer((socket) => {
    let buffer = ""; socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8"); const split = buffer.indexOf("\n"); if (split < 0) return; received = JSON.parse(buffer.slice(0, split));
      socket.write(`${JSON.stringify({ status, bodyText: JSON.stringify(body) })}\n`, () => socket.end());
    });
  });
  await new Promise<void>((resolve) => server!.listen(pipePath, resolve));
  const runtimeFile = path.join(tmpDir, "runtime.json"); fs.writeFileSync(runtimeFile, JSON.stringify({ pipe: pipePath, pid: process.pid }));
  const childEnv: NodeJS.ProcessEnv = { ...process.env, INDEXARC_TOKEN: token, INDEXARC_RUNTIME_FILE: runtimeFile, PORT: "" };
  delete childEnv.INDEXARC_URL;
  const child = spawn(process.execPath, [path.resolve("bin/indexarc.mjs"), "status"], { cwd: path.resolve("."), env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = ""; let stderr = ""; child.stdout!.on("data", (chunk) => { stdout += chunk.toString(); }); child.stderr!.on("data", (chunk) => { stderr += chunk.toString(); });
  const code = await new Promise<number | null>((resolve) => child.on("exit", resolve)); expect(received?.headers?.authorization).toBe(`Bearer ${token}`); expect(received?.url).toBe("/api/cli/secret"); return { code, stdout, stderr };
}

describe("indexarc status over named pipes", () => {
  it("400 name or id required means connected + unlocked", async () => { const result = await runPipedStatus(400); expect(result.code).toBe(0); expect(result.stdout).toContain("token OK; vault unlocked"); });
  it("423 means locked, not uncaught", async () => { const result = await runPipedStatus(423, { error: "Vault is locked" }); expect(result.code).toBe(3); expect(result.stderr).toContain("vault is locked"); expect(result.stderr).not.toContain("uncaughtException"); });
  it("401 means unauthorized, not uncaught", async () => { const result = await runPipedStatus(401); expect(result.code).toBe(4); expect(result.stderr).toContain("token was rejected"); expect(result.stderr).not.toContain("uncaughtException"); });
});
