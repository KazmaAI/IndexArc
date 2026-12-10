// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { CodeBlockView } from "./codeBlockView";

describe("CodeMirror code block", () => {
  it("mounts a CodeMirror view for a fenced block", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const editor = new Editor({
      element: host,
      extensions: [StarterKit.configure({ codeBlock: false }), CodeBlockView],
      content: "<pre data-language=\"ts\"><code>const n = 1</code></pre>",
    });
    const block = host.querySelector(".vault-code-block");
    expect(block).toBeTruthy();
    expect(block?.querySelector(".cm-editor")).toBeTruthy();
    expect(block?.textContent).toContain("const n = 1");
    expect((block as HTMLElement).dir).toBe("ltr");
    expect(block?.querySelector(".cm-content")?.getAttribute("dir")).toBe("ltr");
    const language = block?.querySelector<HTMLInputElement>(".code-language");
    expect(language?.value).toBe("ts");
    language!.value = "python";
    language!.dispatchEvent(new Event("change", { bubbles: true }));
    expect(editor.getHTML()).toContain("data-language=\"python\"");
    expect(editor.getHTML()).toContain("dir=\"ltr\"");
    editor.destroy();
    host.remove();
  });

  it("preserves the CodeMirror caret across an external update", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const editor = new Editor({
      element: host,
      extensions: [StarterKit.configure({ codeBlock: false }), CodeBlockView],
      content: "<pre><code>abcdef</code></pre>",
    });
    const block = host.querySelector(".vault-code-block") as any;
    const cm = block.__cmView;
    expect(cm).toBeTruthy();
    cm.dispatch({ selection: { anchor: 4, head: 4 } });
    // External PM-side rewrite (e.g. undo/rephrase) must not reset caret to 0.
    editor.commands.setContent("<pre><code>abXYcdef</code></pre>");
    expect(cm.state.doc.toString()).toContain("abXYcdef");
    expect(cm.state.selection.main.head).toBe(4);
    editor.destroy();
    host.remove();
  });
});
