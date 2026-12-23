/// <reference types="vite/client" />
import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";
import { pdfLoadOptions } from "./sandbox/parserProtocol";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";

// Keep the browser worker on the renderer version. Server-side pdf-parse ships its own worker.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export function PdfViewer({ base64, name }: { base64: string; name: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [pages, setPages] = useState(0);

  useEffect(() => {
    const root = host.current;
    if (!root || !base64) return;
    let cancelled = false;
    let loading: PDFDocumentLoadingTask | null = null;
    let task: RenderTask | null = null;
    root.replaceChildren();
    setError("");
    setPages(0);

    void (async () => {
      try {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        loading = pdfjs.getDocument(pdfLoadOptions(bytes));
        const doc = await loading.promise;
        if (cancelled) return;
        setPages(doc.numPages);
        const scale = Math.min(2, Math.max(1, (root.clientWidth || 800) / 700));
        for (let n = 1; n <= doc.numPages; n++) {
          if (cancelled) return;
          const page = await doc.getPage(n);
          if (cancelled) return;
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.setAttribute("aria-label", `${name} page ${n}`);
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          task = page.render({ canvas, canvasContext: ctx, viewport });
          await task.promise;
          if (cancelled) return;
          root.appendChild(canvas);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      try { task?.cancel(); } catch {}
      void loading?.destroy().catch(() => {});
      root.replaceChildren();
    };
  }, [base64, name]);

  return (
    <div className="h-full overflow-auto" data-doc-scroll>
      <div ref={host} className="pdf-pages" />
      {error && <p className="p-8 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      {!error && !pages && <p className="p-8 text-sm" style={{ color: "var(--text-muted)" }}>Rendering PDF…</p>}
    </div>
  );
}
