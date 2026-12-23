import { describe, expect, it } from "vitest";
import { dropUntouchedPlaceholders, mergeLoadedTabs } from "./mergeLoadedTabs";
import type { ScratchTab } from "../types";

const tab = (id: string, title: string, content: string, extra: Partial<ScratchTab> = {}): ScratchTab => ({ id, title, content, ...extra });

describe("mergeLoadedTabs", () => {
  it("keeps text typed during the load", () => {
    const server = [tab("a", "Scratch 1", "<p>old</p>", { rev: 3 })];
    const held = [tab("a", "Scratch 1", "<p>new words</p>")];
    expect(mergeLoadedTabs(server, server, held)[0].content).toBe("<p>new words</p>");
    expect(mergeLoadedTabs(server, server, held)[0].rev).toBe(3);
  });

  it("keeps a rename the server has not stored yet", () => {
    const server = [tab("a", "Scratch 1", "<p>x</p>")];
    const local = [tab("a", "Deploy notes", "<p>x</p>", { title_custom: true })];
    const [m] = mergeLoadedTabs(server, local, []);
    expect(m.title).toBe("Deploy notes");
    expect(m.title_custom).toBe(true);
  });

  it("keeps a first-line name when the server is still Scratch", () => {
    const server = [tab("a", "Scratch 2", "<p>x</p>")];
    const local = [tab("a", "Sprint 42", "<p>x</p>")];
    expect(mergeLoadedTabs(server, local, [])[0].title).toBe("Sprint 42");
  });

  it("keeps content typed during first load before the save queue is primed", () => {
    const server = [tab("a", "Scratch 1", "<p>server</p>", { rev: 3 })];
    const local = [tab("a", "Scratch 1", "<p>typed while loading</p>")];
    const [m] = mergeLoadedTabs(server, local, []);
    expect(m.content).toBe("<p>typed while loading</p>");
    expect(m.rev).toBe(3);
  });

  it("keeps a tab created locally during first load", () => {
    const server = [tab("a", "Scratch 1", "<p>server</p>")];
    const local = [tab("a", "Scratch 1", "<p>server</p>"), tab("new-1", "Brand new", "<p>fresh</p>")];
    const merged = mergeLoadedTabs(server, local, []);
    expect(merged.map((t) => t.id)).toEqual(["a", "new-1"]);
    expect(merged[1].content).toBe("<p>fresh</p>");
  });

  it("does not turn the mount placeholder into a new empty note", () => {
    const server = [{ id: "a", title: "Real", content: "<p>text</p>", rev: 3 }];
    const placeholder = { id: "p", title: "Scratch 1", content: "<p></p>" };
    const local = dropUntouchedPlaceholders([placeholder], ["p"]);
    expect(mergeLoadedTabs(server, local, []).map((t) => t.id)).toEqual(["a"]);
  });

  it("keeps a placeholder the user typed in or named, and a blank tab they added", () => {
    const typed = { id: "p", title: "Scratch 1", content: "<p>hello</p>" };
    const named = { id: "p", title: "Plans", content: "<p></p>", title_custom: true };
    const added = { id: "new", title: "Scratch 2", content: "<p></p>" };
    expect(dropUntouchedPlaceholders([typed], ["p"])).toEqual([typed]);
    expect(dropUntouchedPlaceholders([named], ["p"])).toEqual([named]);
    expect(dropUntouchedPlaceholders([added], ["p"])).toEqual([added]);
  });

  it("does not let an old local cache replace a server rename", () => {
    const server = [tab("a", "Kept on server", "<p>x</p>", { title_custom: true })];
    const local = [tab("a", "Scratch 1", "<p>x</p>")];
    expect(mergeLoadedTabs(server, local, [])[0].title).toBe("Kept on server");
  });
});
