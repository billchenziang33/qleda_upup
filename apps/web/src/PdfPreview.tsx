import { useEffect, useRef, useState } from "react";
import { loadPdfPreviewUrl } from "./filePreview";

interface PdfPage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): { promise: Promise<void> };
  cleanup(): void;
}

interface PdfLoadingTask {
  promise: Promise<{ numPages: number; getPage(number: number): Promise<PdfPage> }>;
  destroy(): Promise<void>;
}

interface PdfLibrary {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: { url: string; cMapUrl: string; cMapPacked: boolean; standardFontDataUrl: string; wasmUrl: string; iccUrl: string; isEvalSupported: boolean }): PdfLoadingTask;
}

export function PdfPreview({ url, name }: { url: string; name: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const controller = new AbortController();
    let previewUrl: string | undefined;
    let loadingTask: PdfLoadingTask | undefined;
    setStatus("loading");
    host.replaceChildren();

    async function renderDocument() {
      const base = `${import.meta.env.BASE_URL}pdfjs/`;
      const moduleUrl = new URL(`${base}build/pdf.mjs`, window.location.href).href;
      const pdf = await import(/* @vite-ignore */ moduleUrl) as PdfLibrary;
      const localUrl = await loadPdfPreviewUrl(url, controller.signal);
      previewUrl = localUrl;
      if (controller.signal.aborted) return;
      pdf.GlobalWorkerOptions.workerSrc = `${base}build/pdf.worker.mjs`;
      loadingTask = pdf.getDocument({
        url: localUrl,
        cMapUrl: `${base}web/cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${base}web/standard_fonts/`,
        wasmUrl: `${base}web/wasm/`,
        iccUrl: `${base}web/iccs/`,
        isEvalSupported: false
      });
      const document = await loadingTask.promise;
      for (let number = 1; number <= document.numPages; number += 1) {
        if (controller.signal.aborted) return;
        const page = await document.getPage(number);
        const original = page.getViewport({ scale: 1 });
        const displayWidth = Math.min(1000, Math.max(240, host!.clientWidth - 16));
        const resolution = Math.min(window.devicePixelRatio || 1, 1.5);
        const viewport = page.getViewport({ scale: displayWidth / original.width * resolution });
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${name} - ${number} / ${document.numPages}`);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("PDF canvas is unavailable");
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        if (controller.signal.aborted) return;
        host!.append(canvas);
        page.cleanup();
        setStatus("ready");
      }
    }

    void renderDocument().catch(() => {
      if (!controller.signal.aborted) setStatus("error");
    }).finally(() => {
      if (controller.signal.aborted && previewUrl) URL.revokeObjectURL(previewUrl);
    });
    return () => {
      controller.abort();
      if (loadingTask) void loadingTask.destroy();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [name, url]);

  return <div className="pdf-preview-document" aria-label={name} aria-busy={status === "loading"}>
    {status === "loading" ? <p role="status">正在加载文件...</p> : null}
    {status === "error" ? <div className="preview-fallback" role="alert">
      <p>文件预览暂时不可用，可以打开或下载原文件。</p>
      <a href={url} target="_blank" rel="noreferrer">打开文件</a>
    </div> : null}
    <div ref={hostRef} />
  </div>;
}
