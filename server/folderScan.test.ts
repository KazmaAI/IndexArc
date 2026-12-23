import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { walkFiles, extractText, verifyZipInflatedSize, zipBudgetProblem } from "./services/folderScan.js";
import { deflateRawSync } from "zlib";

// AUD-017 regression: the walk used to be synchronous and unbounded in
// directories/depth — MAX_FILES only capped COLLECTED files, so scanning a
// deep or directory-heavy tree froze the server's event loop to exhaustion.
/** Minimal zip builder (one deflated entry) with a forgeable declared size. */
function buildZip(entryName: string, data: Buffer, declaredUncompressed?: number): Buffer {
  const compressed = deflateRawSync(data);
  const nameBuf = Buffer.from(entryName, "utf8");
  const declared = declaredUncompressed ?? data.length;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(8, 8); // method: deflate
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(nameBuf.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42); // local header offset

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + nameBuf.length, 12);
  eocd.writeUInt32LE(30 + nameBuf.length + compressed.length, 16);

  return Buffer.concat([local, nameBuf, compressed, central, nameBuf, eocd]);
}

describe("zip inflated-size verification (audit 8.1)", () => {
  it("honest small zip passes both declared and actual checks", async () => {
    const buf = buildZip("word/document.xml", Buffer.from("<w>hello</w>"));
    expect(zipBudgetProblem(buf)).toBeNull();
    expect(await verifyZipInflatedSize(buf, 64 * 1024)).toBeNull();
  });

  it("lying central directory (declared small, inflates huge) is refused on actual bytes", async () => {
    const buf = buildZip("word/document.xml", Buffer.from("A".repeat(200_000)), 10);
    // Declared sizes look innocent...
    expect(zipBudgetProblem(buf)).toBeNull();
    // ...but actual inflated bytes blow the budget.
    const problem = await verifyZipInflatedSize(buf, 64 * 1024);
    expect(problem).toMatch(/Expands beyond/);
  });

  it("extractText refuses a lying zip before parsing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-liezip-"));
    try {
      const p = path.join(dir, "evil.docx");
      fs.writeFileSync(p, buildZip("word/document.xml", Buffer.from("A".repeat(70 * 1024 * 1024)), 10));
      const r = await extractText(p);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/Expands beyond/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("parseDocument bounds (audit 8.1)", () => {
  it("capExtractedText truncates with a marker past the cap", async () => {
    const { capExtractedText, MAX_EXTRACTED_TEXT_CHARS } = await import("./services/docParse.js");
    const big = "x".repeat(MAX_EXTRACTED_TEXT_CHARS + 1000);
    const capped = capExtractedText(big);
    expect(capped.length).toBeLessThanOrEqual(MAX_EXTRACTED_TEXT_CHARS + 64);
    expect(capped).toContain("[truncated");
    expect(capExtractedText("short")).toBe("short");
  });

  it("production mode fails closed when no worker bundle exists", async () => {
    const { parseDocument } = await import("./services/docParse.js");
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const r = await parseDocument(".pdf", Buffer.from("x"), { workerPath: null });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/worker unavailable/i);
    } finally {
      if (prev === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prev;
    }
  });
});

describe("walkFiles traversal budgets", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-walk-"));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it("collects files from a normal tree without truncation", async () => {
    fs.mkdirSync(path.join(tmpDir, "src", "util"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "a.env"), "TOKEN=x\n");
    fs.writeFileSync(path.join(tmpDir, "src", "b.txt"), "hello");
    fs.writeFileSync(path.join(tmpDir, "src", "util", "c.json"), "{}");

    const { files, truncated } = await walkFiles(tmpDir);
    expect(truncated).toBe(false);
    expect(files.length).toBe(3);
  });

  it("stops at MAX_DEPTH and reports truncation", async () => {
    // Build a chain 20 levels deep with a file at the bottom.
    let dir = tmpDir;
    for (let i = 0; i < 20; i++) {
      dir = path.join(dir, `d${i}`);
      fs.mkdirSync(dir);
    }
    fs.writeFileSync(path.join(dir, "deep.txt"), "bottom");
    fs.writeFileSync(path.join(tmpDir, "shallow.txt"), "top");

    const { files, truncated } = await walkFiles(tmpDir);
    expect(truncated).toBe(true);
    expect(files).toContain(path.join(tmpDir, "shallow.txt"));
    expect(files).not.toContain(path.join(dir, "deep.txt")); // beyond MAX_DEPTH
  });

  it("caps collected files at MAX_FILES and reports truncation", async () => {
    for (let i = 0; i < 600; i++) {
      fs.writeFileSync(path.join(tmpDir, `f${i}.txt`), "x");
    }
    const { files, truncated } = await walkFiles(tmpDir);
    expect(files.length).toBeLessThanOrEqual(500);
    expect(files.length).toBe(500);
    expect(truncated).toBe(true);
  });

  it("skips dot-directories (except .env files are kept) and IGNORE_DIRS", async () => {
    fs.mkdirSync(path.join(tmpDir, ".git"));
    fs.mkdirSync(path.join(tmpDir, "node_modules"));
    fs.writeFileSync(path.join(tmpDir, ".git", "config"), "x");
    fs.writeFileSync(path.join(tmpDir, "node_modules", "pkg.js"), "x");
    fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET=1");

    const { files } = await walkFiles(tmpDir);
    expect(files).toEqual([path.join(tmpDir, ".env")]);
  });

  it("does not descend into a junction pointing outside the root (audit 8.3)", async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-junction-out-"));
    try {
      fs.writeFileSync(path.join(outside, "secret.env"), "TOKEN=outside");
      fs.writeFileSync(path.join(tmpDir, "inside.txt"), "x");
      let made = true;
      try {
        fs.symlinkSync(outside, path.join(tmpDir, "escape"), "junction");
      } catch {
        made = false; // platform without junction permission — skip gracefully
      }
      if (made) {
        const { files } = await walkFiles(tmpDir);
        expect(files).not.toContain(path.join(tmpDir, "escape", "secret.env"));
        expect(files).toContain(path.join(tmpDir, "inside.txt"));
      }
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("skips symlinked files inside the root (audit 8.3)", async () => {
    const outsideFile = path.join(os.tmpdir(), `indexarc-outside-${Date.now()}.env`);
    fs.writeFileSync(outsideFile, "TOKEN=outside");
    try {
      fs.symlinkSync(outsideFile, path.join(tmpDir, "linked.env"));
      fs.writeFileSync(path.join(tmpDir, "real.env"), "TOKEN=inside");
      const { files } = await walkFiles(tmpDir);
      expect(files).not.toContain(path.join(tmpDir, "linked.env"));
      expect(files).toContain(path.join(tmpDir, "real.env"));
    } finally {
      fs.rmSync(outsideFile, { force: true });
    }
  });

  it("extractText refuses to read through a symlink (audit 8.3)", async () => {
    const target = path.join(tmpDir, "target.txt");
    fs.writeFileSync(target, "hello");
    const link = path.join(tmpDir, "link.txt");
    fs.symlinkSync(target, link);
    const r = await extractText(link);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/symbolic link/i);
  });

  it("does not follow symlinked directories", async () => {
    const real = path.join(tmpDir, "real");
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, "s.txt"), "x");
    fs.symlinkSync(real, path.join(tmpDir, "link"));
    fs.writeFileSync(path.join(tmpDir, "root.txt"), "x");

    const { files } = await walkFiles(tmpDir);
    expect(files).not.toContain(path.join(tmpDir, "link", "s.txt"));
    expect(files).toContain(path.join(tmpDir, "real", "s.txt"));
  });
});

// Minimal one-page PDF with a single text run; xref offsets computed so the
// parser doesn't need to repair the file.
function minimalPdf(text: string): Buffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("extractText — PDF", () => {
  // Explicit timeout: pdf-parse + canvas warm-up can exceed the 5s default
  // under full-suite parallel load (passes solo in <1s). Same budget class
  // as the isolated-worker suite below.
  it("extracts text from a PDF (pdf-parse v2 class API)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-pdf-"));
    try {
      const file = path.join(dir, "keys.pdf");
      fs.writeFileSync(file, minimalPdf("OPENAI_KEY sk-test-abc123"));
      const r = await extractText(file);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.text).toContain("sk-test-abc123");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("scanFileIntoSession — concurrent watcher updates", () => {
  it("two files changed together both keep their candidates", async () => {
    const { VaultStore } = await import("./store.js");
    const { ensurePortableLayout } = await import("./paths.js");
    const { scanFileIntoSession } = await import("./services/folderScan.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-watchrace-"));
    try {
      const paths = ensurePortableLayout(root);
      const store = new VaultStore(paths);
      const dir = path.join(root, "watched");
      fs.mkdirSync(dir);
      const a = path.join(dir, "a.env");
      const b = path.join(dir, "b.env");
      fs.writeFileSync(a, "ALPHA_TOKEN=ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n");
      fs.writeFileSync(b, "BETA_TOKEN=ghp_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n");
      const now = new Date().toISOString();
      store.saveScanSession({
        id: "s1",
        folder_path: dir,
        created_at: now,
        updated_at: now,
        status: "review",
        watching: true,
        summary: {
          folder_path: dir, files_found: 0, files_processed: 0, files_skipped: 0,
          candidates_total: 0, candidates_ready: 0, candidates_needs_review: 0,
          candidates_discarded: 0, provider_used: "heuristic", duration_ms: 0,
        } as any,
        processed_files: [],
        skipped_files: [],
        candidates: [],
        brief: "",
      });
      const settings = store.getSettings();
      await Promise.all([
        scanFileIntoSession(store, settings, "s1", a),
        scanFileIntoSession(store, settings, "s1", b),
      ]);
      const values = store.getScanSession("s1")!.candidates.map((c) => c.value);
      expect(values.some((v) => v.includes("ghp_aaaa"))).toBe(true);
      expect(values.some((v) => v.includes("ghp_bbbb"))).toBe(true);
      expect(store.getScanSession("s1")!.processed_files.length).toBe(2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

// R3.1: binary documents parse in a worker thread with a heap limit and a
// hard deadline. These exercise the real bundled worker and the two limits.
describe("parseDocument — isolated worker", () => {
  let dir = "";
  let bundle = "";

  beforeAll(async () => {
    const esbuild = await import("esbuild");
    const { createRequire } = await import("module");
    // Inside the repo, like dist/: pdf.js resolves @napi-rs/canvas (its
    // DOMMatrix polyfill) relative to the bundle's own path.
    const cache = path.join(process.cwd(), "node_modules", ".cache");
    fs.mkdirSync(cache, { recursive: true });
    dir = fs.mkdtempSync(path.join(cache, "indexarc-parseworker-"));
    bundle = path.join(dir, "parse-worker.cjs");
    // Same flags as the npm build step.
    await esbuild.build({
      entryPoints: [path.join(process.cwd(), "server", "services", "parseWorker.ts")],
      bundle: true,
      platform: "node",
      target: "node24",
      format: "cjs",
      // @aws-sdk/client-s3 is lazy-required only by unzipper's unused s3_v3
      // path (see package.json build externals); ExcelJS never calls it.
      external: ["vite", "electron", "@aws-sdk/client-s3"],
      banner: { js: "const __importMetaUrl = require('url').pathToFileURL(__filename).href;" },
      define: { "import.meta.url": "__importMetaUrl" },
      outfile: bundle,
      logLevel: "silent",
    });
    const req = createRequire(import.meta.url);
    const pdfWorker = path.join(path.dirname(req.resolve("pdf-parse/worker")), "..", "pdf.worker.mjs");
    fs.copyFileSync(pdfWorker, path.join(dir, "pdf.worker.mjs"));
  }, 120_000);

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("extracts PDF text through the bundled worker", async () => {
    const { parseDocument } = await import("./services/docParse.js");
    const r = await parseDocument(".pdf", minimalPdf("AWS_KEY AKIAWORKERTEST123"), { workerPath: bundle });
    expect(r.ok ? "ok" : r.reason).toBe("ok");
    if (r.ok) expect(r.text).toContain("AKIAWORKERTEST123");
  });

  it("reports a corrupt document instead of throwing", async () => {
    const { parseDocument } = await import("./services/docParse.js");
    const r = await parseDocument(".docx", Buffer.from("not a zip at all"), { workerPath: bundle });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/DOCX read failed/);
  });

  it("terminates a parser that never finishes", async () => {
    const { parseDocument } = await import("./services/docParse.js");
    const hang = path.join(dir, "hang.cjs");
    fs.writeFileSync(hang, "setInterval(() => {}, 1000);");
    const t0 = Date.now();
    const r = await parseDocument(".pdf", Buffer.from("x"), { workerPath: hang, timeoutMs: 300 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/timed out/);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it("kills a parser that exceeds its heap limit", async () => {
    const { parseDocument } = await import("./services/docParse.js");
    const hog = path.join(dir, "hog.cjs");
    fs.writeFileSync(hog, "const a = []; for (;;) a.push({ s: 'x'.repeat(1024) + a.length });");
    const r = await parseDocument(".xlsx", Buffer.from("x"), { workerPath: hog, heapMb: 32, timeoutMs: 60_000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/memory limit/);
  }, 90_000);
});

describe("folder watcher — follows the open review session", () => {
  it("merges into the session that is open now when its own session was closed", async () => {
    const { VaultStore } = await import("./store.js");
    const { ensurePortableLayout } = await import("./paths.js");
    const { FolderWatcherManager } = await import("./services/folderWatcher.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-watchfollow-"));
    try {
      const paths = ensurePortableLayout(root);
      const store = new VaultStore(paths);
      const dir = path.join(root, "watched");
      fs.mkdirSync(dir);
      const file = path.join(dir, "c.env");
      fs.writeFileSync(file, "GAMMA_TOKEN=ghp_cccccccccccccccccccccccccccccccccccc\n");
      const session = (id: string, status: "review" | "applied", at: string) => ({
        id, folder_path: dir, created_at: at, updated_at: at, status, watching: true,
        summary: {
          folder_path: dir, files_found: 0, files_processed: 0, files_skipped: 0,
          candidates_total: 0, candidates_ready: 0, candidates_needs_review: 0,
          candidates_discarded: 0, provider_used: "heuristic", duration_ms: 0,
        } as any,
        processed_files: [], skipped_files: [], candidates: [], brief: "",
      });
      store.saveScanSession(session("old", "applied", "2026-01-01T00:00:00.000Z") as any);
      store.saveScanSession(session("open", "review", "2026-01-02T00:00:00.000Z") as any);
      const mgr = new FolderWatcherManager(store, () => store.getSettings());
      const handle = { watcher: { close() {} }, folderId: "f1", folderPath: dir, sessionId: "old", debounce: new Map() };
      (mgr as any).handles.set("f1", handle);
      (mgr as any).queueFile("f1", file);
      for (let i = 0; i < 40 && !store.getScanSession("open")!.candidates.length; i++) await new Promise((r) => setTimeout(r, 100));
      expect(handle.sessionId).toBe("open");
      expect(store.getScanSession("open")!.candidates.map((c) => c.value)).toContain("ghp_cccccccccccccccccccccccccccccccccccc");
      mgr.stopAll();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
