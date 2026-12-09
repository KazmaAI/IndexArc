// @vitest-environment jsdom
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVaultReferencePlugin } from "./useScratchEditor";

let editor: Editor | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { editor?.destroy(); host?.remove(); editor = null; host = null; });

describe("secret-safe vault references", () => {
  it("renders masked interactive key pills in mixed notes + copies on click without expanding secrets", async () => {
    const onCopy = vi.fn();
    host = document.createElement("div"); document.body.appendChild(host);
    editor = new Editor({
      element: host,
      extensions: [StarterKit, Extension.create({ name: "testVaultRefs", addProseMirrorPlugins: () => [createVaultReferencePlugin(onCopy)] })],
      content: "<p>مرحبا {{vault:OPENAI_KEY}} hello</p><p>Ordinary text</p>",
    });
    const pills = [...editor.view.dom.querySelectorAll<HTMLElement>(".vault-ref-pill")];
    expect(pills).toHaveLength(1);
    expect(pills[0].textContent).toBe("🔑 OPENAI_KEY");
    expect(pills[0].dir).toBe("ltr");
    expect(pills[0].getAttribute("data-vault-key")).toBe("OPENAI_KEY");
    expect(editor.view.dom.textContent).not.toContain("actual-secret-value");
    expect(editor.getHTML()).toContain("{{vault:OPENAI_KEY}}");
    expect(editor.getHTML()).not.toContain("actual-secret-value");
    pills[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    pills[0].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(onCopy).toHaveBeenCalledWith("OPENAI_KEY");
  });
});
