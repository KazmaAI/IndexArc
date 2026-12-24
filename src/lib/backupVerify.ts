import fs from "fs";
import os from "os";
import path from "path";

export interface SnapshotVerifyResult {
  ok: boolean;
  reason: "empty" | "unreadable" | "bad-format" | "copied" | "sealed";
  bytes: number;
}

/** Check a snapshot in an isolated copy. The caller's file is only read. */
export function verifySnapshotBuffer(raw: Buffer): SnapshotVerifyResult {
  const copy = Buffer.from(raw);
  if (copy.length === 0) return { ok: false, reason: "empty", bytes: 0 };
  const text = copy.toString("utf8");
  if (!text.trimStart().startsWith("{")) {
    return copy.length >= 32
      ? { ok: true, reason: "sealed", bytes: copy.length }
      : { ok: false, reason: "unreadable", bytes: copy.length };
  }
  try {
    const parsed = JSON.parse(text) as { format?: string; files?: unknown };
    if (parsed.format !== "indexarc-emergency" || !parsed.files || typeof parsed.files !== "object") {
      return { ok: false, reason: "bad-format", bytes: copy.length };
    }
    return { ok: true, reason: "copied", bytes: copy.length };
  } catch {
    return { ok: false, reason: "unreadable", bytes: copy.length };
  }
}

export function verifySnapshotFile(filePath: string): SnapshotVerifyResult {
  const raw = fs.readFileSync(filePath);
  const result = verifySnapshotBuffer(raw);
  if (!result.ok) return result;
  // A snapshot of an unencrypted vault is readable. The copy goes into a new
  // folder with a random name that only this user can open, so nobody on a
  // shared computer can read it or plant a file or link at a guessed path.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-verify-"));
  try {
    const tmp = path.join(dir, "snapshot.iabak");
    fs.writeFileSync(tmp, raw, { mode: 0o600, flag: "wx" });
    const again = fs.readFileSync(tmp);
    if (!again.equals(raw)) return { ok: false, reason: "unreadable", bytes: raw.length };
    return result;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
