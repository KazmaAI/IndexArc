import { mergeAttributes, Node } from "@tiptap/core";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { history, historyKeymap } from "@codemirror/commands";

/** Fenced code inside a rich note uses the same CodeMirror 6 editor as source files. */
export const CodeBlockView = Node.create({
  name: "codeBlock",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      language: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-language") || "",
        renderHTML: (attributes) => (attributes.language ? { "data-language": attributes.language } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "pre", preserveWhitespace: "full" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["pre", mergeAttributes(HTMLAttributes, { dir: "ltr" }), ["code", 0]];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("div");
      dom.className = "vault-code-block";
      dom.dir = "ltr";
      const codeRoot = document.createElement("div");
      const language = document.createElement("input");
      language.type = "text";
      language.className = "code-language";
      language.placeholder = "language";
      language.value = String(node.attrs.language || "");
      language.dir = "ltr";
      language.setAttribute("aria-label", "Code language");
      language.addEventListener("mousedown", (event) => event.stopPropagation());
      language.addEventListener("change", () => {
        const pos = getPos();
        if (typeof pos !== "number") return;
        const current = editor.view.state.doc.nodeAt(pos);
        if (!current || current.type.name !== "codeBlock") return;
        editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, language: language.value.trim() }));
      });
      dom.append(language, codeRoot);
      let syncing = false;
      const view = new EditorView({
        parent: codeRoot,
        state: EditorState.create({
          doc: node.textContent,
          extensions: [
            EditorView.contentAttributes.of({ dir: "ltr" }),
            history(),
            keymap.of(historyKeymap),
          ],
        }),
        dispatch: (transaction) => {
          view.update([transaction]);
          if (!transaction.docChanged || syncing) return;
          const pos = getPos();
          if (typeof pos !== "number") return;
          const text = transaction.newDoc.toString();
          editor.commands.command(({ tr }) => {
            const current = tr.doc.nodeAt(pos);
            if (!current || current.type.name !== "codeBlock") return false;
            syncing = true;
            tr.replaceWith(pos + 1, pos + 1 + current.content.size, editor.schema.text(text));
            syncing = false;
            return true;
          });
        },
      });
      // Expose the CM view for tests/diagnostics without leaking it to the app.
      (dom as any).__cmView = view;
      return {
        dom,
        contentDOM: null,
        stopEvent: () => true,
        ignoreMutation: () => true,
        update(updated) {
          if (updated.type.name !== "codeBlock") return false;
          if (language.value !== String(updated.attrs.language || "")) language.value = String(updated.attrs.language || "");
          const next = updated.textContent;
          if (syncing || next === view.state.doc.toString()) return true;
          if (next !== view.state.doc.toString()) {
            syncing = true;
            // Preserve the CM caret across external PM updates: clamp the
            // current selection into the new doc instead of resetting to 0.
            const head = Math.min(view.state.selection.main.head, next.length);
            const anchor = Math.min(view.state.selection.main.anchor, next.length);
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: next },
              selection: { anchor, head },
            });
            syncing = false;
          }
          return true;
        },
        destroy() {
          view.destroy();
        },
      };
    };
  },
});
