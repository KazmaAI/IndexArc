import { describe, expect, it } from "vitest";
import { acceptGhost, ghostKeyAction, TextIntelligenceService } from "./TextIntelligenceService";

describe("ghost text keyboard", () => {
  it("maps Tab, word accept, and Escape, and ignores Shift+Tab", () => {
    expect(ghostKeyAction({ key: "Tab" })).toBe("all");
    expect(ghostKeyAction({ key: "Tab", shiftKey: true })).toBeNull();
    expect(ghostKeyAction({ key: "ArrowRight", ctrlKey: true })).toBe("word");
    expect(ghostKeyAction({ key: "ArrowRight", metaKey: true })).toBe("word");
    expect(ghostKeyAction({ key: "Escape" })).toBe("dismiss");
    expect(ghostKeyAction({ key: "ArrowLeft" })).toBeNull();
    expect(ghostKeyAction({ key: "ArrowLeft", ctrlKey: true, rtl: true })).toBe("word");
    expect(ghostKeyAction({ key: "ArrowRight", ctrlKey: true, rtl: true })).toBeNull();
  });

  it("accepts the full ghost or the next word and keeps the rest", () => {
    expect(acceptGhost("next words", "all")).toEqual({ taken: "next words", rest: "" });
    expect(acceptGhost("next words", "word")).toEqual({ taken: "next", rest: " words" });
    expect(acceptGhost(" next words", "word")).toEqual({ taken: " next", rest: " words" });
    const service = new TextIntelligenceService();
    service.offer("alpha beta");
    expect(service.accept("word")).toBe("alpha");
    expect(service.current()).toBe(" beta");
    service.dismiss();
    expect(service.current()).toBe("");
  });
});
