import { describe, it, expect } from "vitest";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
// Plain CommonJS engine module without type declarations.
const { LanguageToolService } = require("./languagetool.cjs") as {
  LanguageToolService: any;
};

// AUD-015 regression: the old state machine started at mode="none" and
// _ensureAvailable() returned false on the very first call, so
// startLocalServer() (and the public-API fallback) were unreachable and the
// documented PRIMARY spell engine never ran.
describe("LanguageTool availability state machine", () => {
  it("actually ATTEMPTS local startup on first ensure (jar discovery runs)", async () => {
    const svc = new LanguageToolService();
    let jarLookups = 0;
    svc._findJar = () => {
      jarLookups++;
      return null; // no jar shipped in this environment
    };
    const ok = await svc._ensureAvailable();
    expect(ok).toBe(false); // no jar + public API not opted in
    expect(jarLookups).toBe(1); // ...but it TRIED — the attempt path is reachable
    expect(svc.getMode()).toBe("none"); // determined-unavailable, terminal
    expect(svc.getAvailable()).toBe(false);
  });

  it("single-flights concurrent ensure calls (one startup attempt)", async () => {
    const svc = new LanguageToolService();
    let jarLookups = 0;
    svc._findJar = () => {
      jarLookups++;
      return null;
    };
    await Promise.all([svc._ensureAvailable(), svc._ensureAvailable(), svc._ensureAvailable()]);
    expect(jarLookups).toBe(1);
  });

  it("does not retry after determining unavailable", async () => {
    const svc = new LanguageToolService();
    let jarLookups = 0;
    svc._findJar = () => {
      jarLookups++;
      return null;
    };
    await svc._ensureAvailable();
    await svc._ensureAvailable();
    expect(jarLookups).toBe(1); // terminal "none" — no per-keystroke respawns
  });
});

describe("LanguageTool jar discovery", () => {
  it("never picks up a languagetool.jar from the working directory", async () => {
    const fs = await import("fs");
    const os = await import("os");
    const path = await import("path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-lt-cwd-"));
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "languagetool.jar"), "not a real jar");
    fs.writeFileSync(path.join(dir, "assets", "languagetool.jar"), "not a real jar");
    const previous = process.cwd();
    process.chdir(dir);
    try {
      const found: string | null = new LanguageToolService()._findJar();
      expect(found === null || !path.resolve(found).startsWith(path.resolve(dir))).toBe(true);
    } finally {
      process.chdir(previous);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("LanguageTool local-only requests", () => {
  it("sends nothing to the public API while a local-only request is running", async () => {
    const previous = process.env.INDEXARC_LT_PUBLIC;
    process.env.INDEXARC_LT_PUBLIC = "1";
    try {
      const svc = new LanguageToolService();
      svc.mode = "public";
      svc._ensureAvailable = async () => true;
      const posts: string[] = [];
      svc._post = async (url: string) => {
        posts.push(url);
        return { matches: [] };
      };
      expect(svc.usableNow()).toBe(true);
      await svc.runLocalOnly(async () => {
        expect(svc.usableNow()).toBe(false);
        expect(await svc.check("protected words", "en-US")).toEqual([]);
      });
      expect(posts).toEqual([]);
      expect(svc.usableNow()).toBe(true);
      await svc.check("ordinary words", "en-US");
      expect(posts.length).toBe(1);

      // A failing local server must not fall over to the public API either.
      svc.mode = "local";
      svc.localUrl = "http://127.0.0.1:1";
      svc._post = async (url: string) => {
        posts.push(url);
        throw new Error("local server down");
      };
      await svc.runLocalOnly(() => svc.check("more protected words", "en-US"));
      expect(posts.filter((u) => u.includes("languagetool.org")).length).toBe(1);
      expect(svc.mode).toBe("local");
    } finally {
      if (previous === undefined) delete process.env.INDEXARC_LT_PUBLIC;
      else process.env.INDEXARC_LT_PUBLIC = previous;
    }
  });
});
