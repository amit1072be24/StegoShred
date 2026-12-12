import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export async function renderPdfPage(pdfBytes: Uint8Array, pageNum = 1) {
  const doc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
  const safePage = Math.max(1, Math.min(pageNum, doc.numPages));
  const page = await doc.getPage(safePage);

  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 560 / baseViewport.width);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context failed");

  await page.render({ canvasContext: ctx, viewport }).promise;
  const pageUrl = canvas.toDataURL("image/png");
  const totalPages = doc.numPages;
  await doc.destroy();

  return { pageUrl, totalPages, currentPage: safePage };
}