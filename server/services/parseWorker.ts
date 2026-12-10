import { parentPort, workerData } from "worker_threads";
import fs from "fs";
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
const buf = spec.filePath
  ? fs.readFileSync(spec.filePath)
  : Buffer.from((spec.data as Uint8Array).buffer, (spec.data as Uint8Array).byteOffset, (spec.data as Uint8Array).byteLength);
const work =
  spec.mode === "docxHtml"
    ? parseDocxHtmlInProcess(buf)
    : parseDocumentInProcess(spec.kind as DocKind, buf);
work.then(
  (r) => parentPort?.postMessage(r),
  (e) => parentPort?.postMessage({ ok: false, reason: String(e?.message || e) })
);
