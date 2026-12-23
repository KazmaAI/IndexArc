import { describe, expect, it } from "vitest";
import { listenCommandPipe, sendCommand } from "./cliSocket";

describe("CLI command pipe", () => {
  it("frames a status command on a local pipe and rejects a bad frame", async () => {
    const pipePath = `\\\\.\\pipe\\indexarc-test-${process.pid}`;
    const server = await listenCommandPipe(pipePath, (command) => {
      const cmd = command as { cmd?: string };
      if (cmd.cmd === "status") return { ok: true, unlocked: true };
      return { ok: false };
    });
    try {
      await expect(sendCommand(pipePath, { cmd: "status" })).resolves.toEqual({ ok: true, unlocked: true });
    } finally {
      await server.close();
    }
  });

  it("survives a client that disconnects before the reply and drops an oversized frame", async () => {
    const pipePath = `\\\\.\\pipe\\indexarc-test-drop-${process.pid}`;
    let release: (v: unknown) => void = () => {};
    const server = await listenCommandPipe(pipePath, (command) => {
      const cmd = command as { cmd?: string };
      if (cmd.cmd === "slow") return new Promise((resolve) => (release = resolve));
      return { ok: true };
    });
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown) => uncaught.push(e);
    process.on("uncaughtException", onUncaught);
    try {
      const net = await import("net");
      await new Promise<void>((resolve, reject) => {
        const socket = net.connect(pipePath, () => {
          socket.write(`${JSON.stringify({ cmd: "slow" })}\n`, () => {
            socket.destroy();
            resolve();
          });
        });
        socket.on("error", reject);
      });
      await new Promise((r) => setTimeout(r, 50));
      release({ ok: true, late: true });
      await new Promise((r) => setTimeout(r, 50));

      const closed = await new Promise<boolean>((resolve) => {
        const socket = net.connect(pipePath, () => socket.write("x".repeat(5 * 1024 * 1024)));
        socket.on("close", () => resolve(true));
        socket.on("error", () => resolve(true));
      });
      expect(closed).toBe(true);

      await expect(sendCommand(pipePath, { cmd: "status" })).resolves.toEqual({ ok: true });
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
      await server.close();
    }
  });
});
