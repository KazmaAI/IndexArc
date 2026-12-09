// @vitest-environment jsdom
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVaultReferencePlugin, createWikilinksPlugin } from "./useScratchEditor";

let editor: Editor | null = null;
let host: HTMLDivElement | null = null;

function mount(content: string, onOpen: (title: string) => void, titles: string[] = []) {
  host = document.createElement("div");
  document.body.appendChild(host);
  editor = new Editor({
    element: host,
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      Extension.create({ name: "testWikilinks", addProseMirrorPlugins: () => [createWikilinksPlugin({ getTitles: () => titles, onOpen })] }),
    ],
    content,
  });
  return editor;
}

afterEach(() => { editor?.destroy(); host?.remove(); editor = null; host = null; });

describe("ProseMirror wikilinks", () => {
  it("decorates + clicks normal links outside code, including Arabic", () => {
    const onOpen = vi.fn();
    const instance = mount("<p>[[Meeting Notes]] and [[ملاحظات]]</p><pre><code>[[Nope]]</code></pre><p><code>[[Nope2]]</code></p>", onOpen);
    const links = [...instance.view.dom.querySelectorAll<HTMLElement>(".wikilink")];
    expect(links.map((link) => link.getAttribute("data-wikilink-title"))).toEqual(["Meeting Notes", "ملاحظات"]);
    expect(instance.view.dom.textContent).toContain("[[Nope]]"); // content remains, just no decoration
    expect(instance.view.dom.querySelectorAll(".wikilink").length).toBe(2);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    instance.view.someProp("handleClick", (handler) => handler(instance.view, 3, event));
    expect(onOpen).toHaveBeenCalledWith("Meeting Notes");
  });

  it("offers suggestions for an open [[ query", () => {
    const instance = mount("<p></p>", () => {}, ["Meeting Notes", "ملاحظات", "Other"]);
    instance.commands.setContent("<p>[[</p>");
    instance.commands.setTextSelection(3);
    instance.view.dispatch(instance.state.tr.insertText("Meet", 3, 3));
    const popup = document.body.querySelector<HTMLElement>(".wikilink-suggestion-popup");
    expect(popup?.hidden).toBe(false);
    expect(popup?.textContent).toContain("Meeting Notes");
    expect(popup?.textContent).not.toContain("Other");
  });
});
