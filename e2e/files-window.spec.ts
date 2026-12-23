// Electron E2E for the Files window: open a real .txt from disk through the
// normal CLI/association path, edit it in the CodeMirror source editor, save,
// inspect the version history and restore an older copy.
import { test, expect, _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import fs from "fs";
import os from "os";
import path from "path";
import ExcelJS from "exceljs";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-files-e2e-"));
const FILES = fs.mkdtempSync(path.join(os.tmpdir(), "indexarc-files-docs-"));
const FILE = path.join(FILES, "note.txt");
fs.writeFileSync(FILE, "alpha beta gamma\nsecond line 42\n", "utf8");

const log: string[] = [];

async function docsWindow(app: ElectronApplication): Promise<Page> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const found = app.windows().find((p) => /surface=docs/.test(p.url()));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No Files window; windows: ${app.windows().map((w) => w.url()).join(", ")}`);
}

/** Poll the file on disk until it reaches the expected content. */
async function diskIs(expected: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (fs.readFileSync(FILE, "utf8") === expected) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  expect(fs.readFileSync(FILE, "utf8")).toBe(expected);
}

test("Files window edits, saves, keeps history and restores", async () => {
  const app = await electron.launch({
    args: [path.resolve("electron-main.cjs"), FILE],
    env: { ...process.env, INDEXARC_ROOT: ROOT, ELECTRON_ENABLE_LOGGING: "0" },
    timeout: 60_000,
  });
  try {
    app.process().stdout?.on("data", (d) => log.push(`[main] ${String(d).trimEnd()}`));
    app.process().stderr?.on("data", (d) => log.push(`[main:err] ${String(d).trimEnd()}`));
    const page = await docsWindow(app);
    page.on("pageerror", (e) => log.push(`[pageerror] ${e}`));
    await page.waitForLoadState("domcontentloaded");

    // The real file content is rendered in the source editor.
    await expect(page.locator(".cm-content")).toContainText("alpha beta gamma", { timeout: 30_000 });
    const enable = page.getByRole("button", { name: /Enable disk editing/i });
    await expect(enable).toBeVisible();
    await enable.click();
    await expect(enable).toHaveCount(0);
    await expect(page.getByText(path.basename(FILE), { exact: true }).first()).toBeVisible();

    // Edit + Ctrl+S writes through the same trusted IPC the UI button uses.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("EDITED");
    const edited = "alpha beta gamma\nsecond line 42\nEDITED";
    await page.keyboard.press("Control+s");
    await diskIs(edited);

    // A version of the previous contents was kept on save.
    await page.getByRole("button", { name: "History" }).click();
    await expect(page.getByText("Saved versions")).toBeVisible();
    await expect(page.getByRole("button", { name: "Restore" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).first().click();
    await diskIs("alpha beta gamma\nsecond line 42\n");

    // Regex find selects a variable-length match.
    await page.getByRole("button", { name: "Find" }).click();
    const find = page.getByPlaceholder("Find in this file");
    await find.fill("\\d+");
    await page.getByRole("button", { name: "Regular expression" }).click();
    await expect(page.getByText(/1 of 1/)).toBeVisible();
  } catch (e) {
    throw new Error(`${e}\n${log.join("\n")}`);
  } finally {
    await quitApp(app);
  }
});

async function quitApp(app: ElectronApplication) {
  // Capture the child process BEFORE quitting: once the app closes,
  // app.process() can throw even though the process (holding the global
  // single-instance lock) is still alive.
  let proc: ReturnType<ElectronApplication["process"]> | null = null;
  try {
    proc = app.process();
  } catch { /* already closed */ }
  await Promise.race([
    app.waitForEvent("close", { timeout: 20_000 }).catch(() => {}),
    app.evaluate(({ app }) => app.quit()).catch(() => {}),
  ]);
  // The next launch takes the same single-instance lock, so the old process
  // must be gone first or the new one forwards its file and exits 0 before
  // Playwright attaches.
  if (proc && proc.exitCode === null) {
    await Promise.race([
      new Promise((resolve) => proc.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 10_000)),
    ]);
  }
}

async function openFileApp(file: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [path.resolve("electron-main.cjs"), file],
    env: { ...process.env, INDEXARC_ROOT: ROOT, ELECTRON_ENABLE_LOGGING: "0" },
    timeout: 60_000,
  });
  const page = await docsWindow(app);
  await page.waitForLoadState("domcontentloaded");
  return { app, page };
}

test("JSONL opens as editable text", async () => {
  const jsonl = path.join(FILES, "events.jsonl");
  fs.writeFileSync(jsonl, '{"id":1}\n{"id":2}\n', "utf8");
  const { app, page } = await openFileApp(jsonl);
  try {
    await expect(page.locator(".cm-content")).toContainText('"id":1', { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Save" })).toBeVisible();
  } finally {
    await quitApp(app);
  }
});

test("MD file: each quoted block carries its own copy button", async () => {
  const md = path.join(FILES, "prompts.md");
  fs.writeFileSync(
    md,
    "# Prompts\n\n> Write a haiku about rain.\n> Keep it under twenty syllables.\n\n> Translate the last line into Arabic.\n\n```\nSummarise this in five words.\n```\n",
    "utf8",
  );
  const { app, page } = await openFileApp(md);
  try {
    // Wait for the editor surface itself, not just the toolbar.
    await expect(page.locator("[data-doc-scroll]")).toContainText("Write a haiku about rain.", { timeout: 30_000 });
    // One in-place button per block (2 quotes + 1 fenced block).
    await expect(page.locator("[data-block-copy-idx]")).toHaveCount(3, { timeout: 30_000 });
    await page.locator("blockquote").first().hover();
    const btn = page.getByRole("button", { name: /^Copy block 1:/ });
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(page.locator("p:text-is('Block copied')")).toBeVisible();
  } finally {
    await quitApp(app);
  }
});

test("TXT file: quoted blocks carry copy buttons in the source editor", async () => {
  const txt = path.join(FILES, "prompts.txt");
  fs.writeFileSync(txt, "> first prompt\n> still first\n\n> second prompt\n", "utf8");
  const { app, page } = await openFileApp(txt);
  try {
    await expect(page.locator(".cm-content")).toContainText("first prompt", { timeout: 30_000 });
    await expect(page.locator(".cm-copy-block-btn")).toHaveCount(2, { timeout: 30_000 });
    await page.locator(".cm-line").first().hover();
    await page.locator(".cm-copy-block-btn").first().click();
    await expect(page.locator("p:text-is('Block copied')")).toBeVisible();
  } finally {
    await quitApp(app);
  }
});

test("XLSX opens as a read-only viewer", async () => {
  const xlsx = path.join(FILES, "sheet.xlsx");
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Data");
  sheet.addRow(["name", "value"]);
  sheet.addRow(["alpha", "42"]);
  await wb.xlsx.writeFile(xlsx);
  const { app, page } = await openFileApp(xlsx);
  try {
    await expect(page.locator(".cm-content")).toContainText("alpha", { timeout: 30_000 });
    await expect(page.getByText("Read-only")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  } finally {
    await quitApp(app);
  }
});
