/** pdf.js, loaded with the first PDF. The legacy build also runs on older WebKit (Linux). */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { readFile } from "./files";

export { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
export type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(workerUrl, document.baseURI).href;
const data = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

/** Open a stored PDF. Call `destroy` on the result when done, also while it is loading. */
export function openPdf(src: string): { doc: Promise<pdfjs.PDFDocumentProxy>; destroy: () => void } {
  let task: pdfjs.PDFDocumentLoadingTask | null = null;
  let gone = false;
  const doc = (async () => {
    const bytes = await (await readFile(src)).arrayBuffer();
    if (gone) throw new Error("closed");
    task = pdfjs.getDocument({
      data: bytes,
      cMapUrl: data("cmaps"),
      cMapPacked: true,
      standardFontDataUrl: data("standard_fonts"),
      wasmUrl: data("wasm"),
    });
    try {
      return await task.promise;
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === "PasswordException") throw new Error("This PDF has a password. Open it in its own program.");
      if (name === "InvalidPDFException") throw new Error("This file is not a readable PDF.");
      throw e;
    }
  })();
  return {
    doc,
    destroy: () => {
      gone = true;
      void task?.destroy();
    },
  };
}

/** Largest canvas drawn, in pixels: a big drawing zoomed in stays within memory. */
const MAX_PIXELS = 24_000_000;

/** Draw a page on a canvas at `scale` (CSS pixels per PDF point), sharp on this screen. */
export function drawPage(page: pdfjs.PDFPageProxy, canvas: HTMLCanvasElement, scale: number) {
  const base = page.getViewport({ scale });
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
  canvas.width = Math.max(1, Math.floor(base.width * ratio));
  canvas.height = Math.max(1, Math.floor(base.height * ratio));
  return page.render({ canvas, viewport: page.getViewport({ scale: scale * ratio }) });
}
