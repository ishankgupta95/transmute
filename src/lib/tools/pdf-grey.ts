import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { encodePageCanvas, greyPdf, loadPdfjsDocument } from "./pdf-engine";

export interface GreyPdfOptions {
  /** Keep the text and lines, or turn every page into a picture. */
  method: "keep" | "pictures";
  /** Pictures only. */
  dpi: number;
}

const JPEG_QUALITY = 0.85;

/** Take the colour out of a drawn page. */
export function greyCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser could not open a canvas for this page.");
  ctx.globalCompositeOperation = "saturation";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";
}

export async function greyscalePdf(
  file: File,
  { method, dpi }: GreyPdfOptions,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  const data = await file.arrayBuffer();
  throwIfAborted(ctx.signal);
  const bytes = method === "keep" ? await greyPdf(data) : await pagesAsGreyPictures(data, dpi, ctx);
  throwIfAborted(ctx.signal);
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  return {
    blob,
    fileName: `${file.name.replace(/\.pdf$/i, "")}-grayscale.pdf`,
    originalSize: file.size,
    newSize: blob.size,
  };
}

async function pagesAsGreyPictures(
  data: ArrayBuffer,
  dpi: number,
  { onProgress, signal }: ProcessingContext,
): Promise<Uint8Array> {
  const [{ PDFDocument }, { rasterSize, releaseCanvas, renderPageExactly }] = await Promise.all([
    import("pdf-lib"),
    import("./pdf-redact"),
  ]);
  const source = await loadPdfjsDocument(data);
  try {
    const output = await PDFDocument.create({ updateMetadata: false });
    for (let n = 1; n <= source.numPages; n++) {
      throwIfAborted(signal);
      const page = await source.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const canvas = await renderPageExactly(page, rasterSize(width, height, dpi), signal);
      try {
        greyCanvas(canvas);
        const blob = await encodePageCanvas(canvas, n, "image/jpeg", JPEG_QUALITY);
        const image = await output.embedJpg(await blob.arrayBuffer());
        output.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
      onProgress?.((n / source.numPages) * 95);
    }
    return await output.save();
  } finally {
    await source.loadingTask.destroy();
  }
}
