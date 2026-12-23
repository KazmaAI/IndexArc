// @ts-check
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  selectFolder: () => ipcRenderer.invoke("select-folder"),
  isElectron: true,
  checkOllamaInstalled: () => ipcRenderer.invoke("check-ollama-installed"),
  installOllama: () => ipcRenderer.invoke("install-ollama"),
  startOllama: () => ipcRenderer.invoke("start-ollama"),
  openExternal: (/** @type {string} */ url) => ipcRenderer.invoke("open-external", url),
  getApiToken: () => ipcRenderer.invoke("get-api-token"),
  onServerEvent: (/** @type {(msg: { event: string, data: unknown }) => void} */ cb) => {
    /** @param {unknown} _e @param {{ event: string, data: unknown }} msg */
    const handler = (_e, msg) => { try { cb(msg); } catch {} };
    ipcRenderer.on("server-event", handler);
    return () => ipcRenderer.removeListener("server-event", handler);
  },
  copyText: (/** @type {string} */ text, /** @type {number | undefined} */ clearAfterMs, /** @type {string | undefined} */ html) => ipcRenderer.invoke("copy-text", text, clearAfterMs, html),
  readDocFile: (/** @type {string} */ filePath) => ipcRenderer.invoke("docs-read", filePath),
  pickDocFiles: () => ipcRenderer.invoke("docs-pick"),
  pickSaveDocFile: (/** @type {string} */ defaultName) => ipcRenderer.invoke("docs-pick-save-md", defaultName),
  writeDocFile: (/** @type {string} */ filePath, /** @type {string} */ text) => ipcRenderer.invoke("docs-write", filePath, text),
  writeDocFileSync: (/** @type {string} */ filePath, /** @type {string} */ text) => ipcRenderer.sendSync("docs-write-sync", filePath, text),
  takePendingDocs: () => ipcRenderer.invoke("docs-take-pending"),
  encryptText: (/** @type {string} */ text) => ipcRenderer.invoke("text-encrypt", text),
  decryptText: (/** @type {string} */ encoded) => ipcRenderer.invoke("text-decrypt", encoded),
  listDocBackups: (/** @type {string} */ filePath) => ipcRenderer.invoke("docs-backups", filePath),
  readDocBackup: (/** @type {string} */ filePath, /** @type {string} */ id) => ipcRenderer.invoke("docs-backup-read", filePath, id),
  // Every on* subscription returns a function that removes it again, so a
  // component that subscribes in an effect can unsubscribe in its cleanup.
  onDocsOpen: (/** @type {(paths: string[]) => void} */ cb) => {
    const handler = (/** @type {unknown} */ _e, /** @type {string[]} */ paths) => { try { cb(paths || []); } catch {} };
    ipcRenderer.on("docs-open", handler);
    return () => ipcRenderer.removeListener("docs-open", handler);
  },
  onDocsRequestClose: (/** @type {() => void} */ cb) => {
    const handler = () => { try { cb(); } catch {} };
    ipcRenderer.on("docs-request-close", handler);
    return () => ipcRenderer.removeListener("docs-request-close", handler);
  },
  docsCloseResult: (/** @type {boolean} */ proceed) => ipcRenderer.send("docs-close-result", proceed),
  openFilesWindow: () => ipcRenderer.invoke("docs-open-window"),
  // Quit handshake for the Files window: main asks us to write every dirty
  // file synchronously, then we acknowledge so the process can exit.
  onDocsFlushRequest: (/** @type {() => void} */ cb) => {
    const handler = () => { try { cb(); } catch {} };
    ipcRenderer.on("docs-flush-request", handler);
    return () => ipcRenderer.removeListener("docs-flush-request", handler);
  },
  docsFlushComplete: () => ipcRenderer.send("docs-flush-complete"),
  notifyScratchpadChanged: () => ipcRenderer.send("scratchpad-changed-from-doc"),
  onScratchpadChanged: (/** @type {() => void} */ cb) => {
    const handler = () => { try { cb(); } catch {} };
    ipcRenderer.on("scratchpad-changed", handler);
    return () => ipcRenderer.removeListener("scratchpad-changed", handler);
  },
  setFileAssociation: (/** @type {string} */ ext, /** @type {boolean} */ enabled) => ipcRenderer.invoke("file-assoc", ext, enabled),
  spellcheckWords: (/** @type {string[]} */ words) => ipcRenderer.invoke("spellcheck-words", words),
  spellcheckSuggest: (/** @type {string} */ word) => ipcRenderer.invoke("spellcheck-suggest", word),
  addCustomWord: (/** @type {string} */ word) => ipcRenderer.invoke("add-custom-word", word),
  // Quit handshake: main asks the renderer to flush unsaved notes before the
  // app exits; the renderer answers when its save queue is drained.
  onFlushRequest: (/** @type {() => void} */ cb) => {
    const handler = () => { try { cb(); } catch {} };
    ipcRenderer.on("flush-request", handler);
    return () => ipcRenderer.removeListener("flush-request", handler);
  },
  flushComplete: () => ipcRenderer.send("flush-complete"),
  // Auto-update (shared/updater.cjs). Nothing reaches the network until the
  // renderer calls checkForUpdates.
  checkForUpdates: () => ipcRenderer.invoke("update-check"),
  downloadUpdate: () => ipcRenderer.invoke("update-download"),
  installUpdate: () => ipcRenderer.invoke("update-install"),
  onUpdateEvent: (/** @type {(name: string, payload: unknown) => void} */ cb) => {
    /** @type {(() => void)[]} */
    const off = [];
    for (const name of ["update-progress", "update-ready", "update-error"]) {
      const handler = (/** @type {unknown} */ _e, /** @type {unknown} */ payload) => {
        try { cb(name, payload); } catch {}
      };
      ipcRenderer.on(name, handler);
      off.push(() => ipcRenderer.removeListener(name, handler));
    }
    return () => { for (const fn of off) fn(); };
  },
});

// On right-click inside a text field, select the word under the cursor when
// nothing is selected. This lets the main-process context menu read the word
// (via params.selectionText) so it can offer spelling suggestions — both
// Chromium's native ones and our own Arabic ones, which Chromium's built-in
// spellchecker does not provide.
// \p{L} matches letters of ANY script (Latin, Arabic, ...), so this works
// for mixed-language text without needing per-language handling.
const WORD_CHAR = /[\p{L}\p{M}\p{N}_'-]/u;

/**
 * @param {HTMLInputElement | HTMLTextAreaElement} el
 * @param {number} pos
 */
function selectWordAt(el, pos) {
  const value = el.value;
  if (!value) return;
  let start = pos;
  let end = pos;
  while (start > 0 && WORD_CHAR.test(value[start - 1])) start--;
  while (end < value.length && WORD_CHAR.test(value[end])) end++;
  if (end > start) {
    try {
      el.setSelectionRange(start, end);
    } catch (_) {
      /* some input types don't support selection */
    }
  }
}

// Same idea as selectWordAt, but for contentEditable regions (e.g. the note
// editor), where there is no .value/.selectionStart to work with — the word
// boundaries have to be found by walking the actual text node under the
// click point.
/**
 * @param {number} x
 * @param {number} y
 */
function selectWordInContentEditable(x, y) {
  const sel = window.getSelection();
  if (!sel) return;
  let range = null;
  if (typeof document.caretRangeFromPoint === "function") {
    range = document.caretRangeFromPoint(x, y);
  } else if (typeof document.caretPositionFromPoint === "function") {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) {
      range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
    }
  }
  if (!range) return;
  const node = range.startContainer;
  if (!node || node.nodeType !== Node.TEXT_NODE) return;
  const text = node.nodeValue || "";
  let start = range.startOffset;
  let end = start;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
  while (end < text.length && WORD_CHAR.test(text[end])) end++;
  if (end <= start) return;
  try {
    const wordRange = document.createRange();
    wordRange.setStart(node, start);
    wordRange.setEnd(node, end);
    sel.removeAllRanges();
    sel.addRange(wordRange);
  } catch (_) {
    /* best-effort */
  }
}

window.addEventListener(
  "contextmenu",
  (e) => {
    const el = /** @type {HTMLElement | null} */ (e.target);
    if (!el) return;
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const field = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (el);
      if (typeof field.selectionStart !== "number") return;
      // Only auto-select when the user hasn't already made a selection.
      if (field.selectionStart !== field.selectionEnd) return;
      selectWordAt(field, field.selectionStart);
      return;
    }
    const editable = el.closest && el.closest('[contenteditable="true"]');
    if (!editable) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return; // respect an existing manual selection
    selectWordInContentEditable(e.clientX, e.clientY);
  },
  true
);
