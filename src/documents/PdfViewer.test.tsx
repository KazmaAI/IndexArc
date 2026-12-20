// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { getDocument } from "pdfjs-dist";
import { PdfViewer } from "./PdfViewer";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }));

it("releases the loading task even when closed before the first page", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const destroy = vi.fn().mockResolvedValue(undefined);
  vi.mocked(getDocument).mockReturnValue({
    promise: new Promise(() => {}),
    destroy,
  } as unknown as ReturnType<typeof getDocument>);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<PdfViewer name="sample" base64="YWJj" />));
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  expect(destroy).toHaveBeenCalledOnce();
});
