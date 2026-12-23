import net from "net";

export interface PipeServer {
  path: string;
  close: () => Promise<void>;
}

/** One frame is a request line; anything larger than this is not ours. */
const MAX_FRAME_CHARS = 4 * 1024 * 1024;

/** Newline-framed JSON commands on a user-local pipe. The handler returns one JSON object. */
export function listenCommandPipe(
  pipePath: string,
  handle: (command: unknown) => unknown,
): Promise<PipeServer> {
  const server = net.createServer((socket) => {
    let buffer = "";
    // A client that dies mid-request must not take the server down: an
    // unhandled socket 'error' would reach uncaughtException and restart it.
    socket.on("error", () => socket.destroy());
    const reply = (value: unknown) => {
      if (socket.destroyed || !socket.writable) return;
      try {
        socket.write(`${JSON.stringify(value)}\n`);
      } catch {
        socket.destroy();
      }
    };
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.length > MAX_FRAME_CHARS && !buffer.includes("\n")) {
        socket.destroy();
        return;
      }
      let split = buffer.indexOf("\n");
      while (split >= 0) {
        const line = buffer.slice(0, split);
        buffer = buffer.slice(split + 1);
        try {
          Promise.resolve(handle(JSON.parse(line))).then(
            (value) => reply(value),
            () => reply({ ok: false, error: "bad-frame" }),
          );
        } catch {
          reply({ ok: false, error: "bad-frame" });
        }
        split = buffer.indexOf("\n");
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipePath, () => {
      resolve({
        path: pipePath,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

export function sendCommand(pipePath: string, command: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipePath);
    let buffer = "";
    socket.on("error", reject);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const split = buffer.indexOf("\n");
      if (split >= 0) {
        socket.end();
        try {
          resolve(JSON.parse(buffer.slice(0, split)));
        } catch (error) {
          reject(error);
        }
      }
    });
    socket.write(`${JSON.stringify(command)}\n`);
  });
}
