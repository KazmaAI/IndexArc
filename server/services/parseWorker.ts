import { parentPort, workerData } from "worker_threads";
import fs from "fs";
import path from "path";
import {
  parseDocumentInProcess,
  parseDocxHtmlInProcess,
  type DocKind,
} from "./docParse.js";

// Entry for dist/parse-worker.cjs. Parses one document and posts the result;
// the parent terminates it after. Two launch modes:
//  - server (worker_threads): workerData { kind, data } / { kind, mode, data }
//  - Electron main (utilityProcess): argv[2] = JSON { kind, mode, filePath }
//    — the parse runs OUT of the main process (audit 8.2), and the worker
//    reads the file itself so no file bytes cross IPC.
export interface ParseWorkerSpec {
  kind: DocKind;
  mode?: "text" | "docxHtml";
  filePath?: string;
  data?: Uint8Array;
}

function loadSpec(): ParseWorkerSpec {
  const argvSpec = process.argv[2];
  if (argvSpec) {
    try {
      return JSON.parse(argvSpec) as ParseWorkerSpec;
    } catch {
      /* fall through to workerData */
    }
  }
  return (workerData || {}) as ParseWorkerSpec;
}

const spec = loadSpec();
const KINDS = new Set([".docx", ".pdf", ".xlsx"]);
const kind = KINDS.has(String(spec.kind)) ? (spec.kind as DocKind) : null;
if (!kind) throw new Error(`Unsupported document kind: ${String(spec.kind)}`);
const filePath = typeof spec.filePath === "string" && spec.filePath ? path.resolve(spec.filePath) : "";
if (filePath && path.extname(filePath).toLowerCase() !== kind) {
  throw new Error(`Refusing to parse ${path.extname(filePath) || "an extensionless file"} as ${kind}`);
}
const buf = filePath
  ? // NOSONAR: the path is the document the caller explicitly opened; it is absolute, its extension must match the parser kind, and the parse worker has no vault access.
    fs.readFileSync(filePath)
  : Buffer.from((spec.data as Uint8Array).buffer, (spec.data as Uint8Array).byteOffset, (spec.data as Uint8Array).byteLength);
const work =
  spec.mode === "docxHtml"
    ? parseDocxHtmlInProcess(buf)
    : parseDocumentInProcess(kind, buf);
work.then(
  (r) => parentPort?.postMessage(r),
  (e) => parentPort?.postMessage({ ok: false, reason: String(e?.message || e) })
);
