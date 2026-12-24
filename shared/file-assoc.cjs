// @ts-check
// Windows file-type registration for the document window.
// The user turns each type on. Nothing is registered until then.

const KINDS = {
  md: { exts: [".md", ".markdown"], label: "Markdown file" },
  txt: { exts: [".txt", ".text", ".log"], label: "Text file" },
  json: { exts: [".json", ".jsonc", ".jsonl", ".ndjson"], label: "JSON file" },
  yaml: { exts: [".yaml", ".yml"], label: "YAML file" },
  data: { exts: [".toml", ".ini", ".cfg", ".conf", ".xml", ".csv", ".tsv"], label: "Text data file" },
  pdf: { exts: [".pdf"], label: "PDF file (read-only)" },
  doc: { exts: [".docx"], label: "Word file (read-only)" },
  sheet: { exts: [".xlsx"], label: "Spreadsheet file (read-only)" },
};

/**
 * @param {string} kind
 * @param {string} exe absolute path to KazVault.exe
 * @returns {{ kind: string, exts: string[], id: string, label: string, command: string } | null}
 */
function associationPlan(kind, exe) {
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return null;
  const spec = KINDS[/** @type {keyof typeof KINDS} */ (kind)];
  if (!spec || typeof exe !== "string" || !exe.trim()) return null;
  // The id keeps the old app name: it is what existing registrations point at.
  const id = `IndexArc.${kind}`;
  return {
    kind,
    exts: spec.exts,
    id,
    label: `KazVault ${spec.label}`,
    command: `"${exe}" "%1"`,
  };
}

/**
 * A registered type whose program is gone (the exe was renamed or moved by an
 * update) must be pointed at the running exe. A command whose program still
 * exists is another copy of the app and is left alone.
 *
 * @param {string | null | undefined} current the registered open command
 * @param {{ command: string }} plan
 * @param {(file: string) => boolean} exists
 * @returns {boolean}
 */
function needsRepair(current, plan, exists) {
  if (!current || current === plan.command) return false;
  const m = /^"([^"]+)"/.exec(current);
  return !!m && !exists(m[1]);
}

module.exports = { associationPlan, needsRepair, KINDS };
