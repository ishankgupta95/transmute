import { PDFDocument, PDFName } from "pdf-lib";
import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { abortError, throwIfAborted } from "@/lib/utils/abort";
import { MAX_CANVAS_DIMENSION } from "./image-edit-core";
import { encodePageCanvas, loadPdfjsDocument } from "./pdf-engine";
import type { RedactBox, RedactDpi } from "./redact-boxes";

/**
 * Redaction by rasterising.
 *
 * ⚠ READ BEFORE CHANGING HOW THE OUTPUT IS BUILT.
 *
 * A black rectangle drawn over a PDF page hides nothing: the text under it is
 * still in the file, and copy-paste or any extractor reads it back. So the
 * output never contains any part of the source document. Every page is rendered
 * to pixels, the boxes are painted INTO the pixels, and the pixels become the
 * only content of a page in a brand-new document. There is no text layer to
 * extract because none is ever written, and nothing hidden can come along
 * because no source object is ever read into the output.
 *
 * Three rules keep that true:
 *
 *  1. Never `copyPages`, `PDFDocument.load` or `embedPdf` the source here. A
 *     copied page brings its content stream, annotations and resources.
 *  2. Rasterise EVERY page, boxes or not. An unmarked page can hold the same
 *     secret in its text, a link, a form field or a hidden layer.
 *  3. Fail loudly. A box that cannot be applied, a canvas that did not paint, or
 *     an output that still has text must stop the run. A redacted-looking file
 *     that is not redacted is the worst thing this tool can produce.
 *
 * `src/__tests__/e2e/conversion/redact-pdf.spec.ts` holds the proof, including
 * a control showing its checks catch the draw-a-rectangle version.
 */

export interface RedactPdfOptions {
  boxes: readonly RedactBox[];
  dpi: RedactDpi;
}

export interface RedactPdfResult extends ProcessedResult {
  pageCount: number;
  /** Pages too big for a canvas at the chosen resolution, and what they got. */
  reducedPages: { page: number; dpi: number }[];
}

export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** High, because every page is re-encoded and text has to stay readable. */
const JPEG_QUALITY = 0.92;
const POINTS_PER_INCH = 72;

type PdfjsDocument = Awaited<ReturnType<typeof loadPdfjsDocument>>;
type PdfjsPage = Awaited<ReturnType<PdfjsDocument["getPage"]>>;

/**
 * Pixel size of a page `widthPt` × `heightPt` at `dpi`, brought down if a side
 * would pass what a canvas can hold. Rounded UP so the raster is never coarser
 * than asked for.
 */
export function rasterSize(
  widthPt: number,
  heightPt: number,
  dpi: number,
): { width: number; height: number; dpi: number; reduced: boolean } {
  const longest = Math.max(widthPt, heightPt);
  const limit = (MAX_CANVAS_DIMENSION / longest) * POINTS_PER_INCH;
  const used = Math.min(dpi, limit);
  const px = (pt: number) =>
    Math.min(MAX_CANVAS_DIMENSION, Math.max(1, Math.ceil((pt * used) / POINTS_PER_INCH - 1e-6)));
  return { width: px(widthPt), height: px(heightPt), dpi: Math.floor(used), reduced: used < dpi };
}

/**
 * The whole pixels a box touches. Rounded OUTWARD on all four sides: rounding
 * to nearest can leave a sliver of the covered text showing along an edge.
 */
export function boxToPixels(
  box: Pick<RedactBox, "x" | "y" | "width" | "height">,
  canvas: { width: number; height: number },
): PixelRect {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const left = clamp(Math.floor(box.x * canvas.width), canvas.width);
  const top = clamp(Math.floor(box.y * canvas.height), canvas.height);
  const right = clamp(Math.ceil((box.x + box.width) * canvas.width), canvas.width);
  const bottom = clamp(Math.ceil((box.y + box.height) * canvas.height), canvas.height);
  return { left, top, width: right - left, height: bottom - top };
}

/** Refuse a box that would cover nothing, instead of quietly leaving it out. */
function assertBoxes(boxes: readonly RedactBox[], pageCount: number): void {
  if (boxes.length === 0) throw new Error("Draw at least one box over what you want to remove.");
  for (const box of boxes) {
    const usable =
      Number.isInteger(box.page) &&
      box.page >= 1 &&
      box.page <= pageCount &&
      [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
      box.width > 0 &&
      box.height > 0 &&
      box.x < 1 &&
      box.y < 1 &&
      box.x + box.width > 0 &&
      box.y + box.height > 0;
    if (!usable) {
      throw new Error(
        `One of the boxes on page ${box.page} is not on the page, so nothing was redacted. Remove it or draw it again.`,
      );
    }
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Your browser could not open a canvas for this page.");
  return ctx;
}

/**
 * Render a page so it fills the canvas exactly, edge to edge.
 *
 * pdf.js's own viewport gives a fractional pixel size that a canvas truncates,
 * which leaves the picture up to a pixel out of step with the page. A box is a
 * fraction of the page, so the preview it is drawn on and the raster it is
 * applied to both come through here and cannot disagree.
 */
export async function renderPageExactly(
  page: PdfjsPage,
  size: { width: number; height: number },
  signal?: AbortSignal,
): Promise<HTMLCanvasElement> {
  throwIfAborted(signal);
  const viewport = page.getViewport({ scale: 1 });
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  // Opened first so pdf.js, which asks the canvas for its context, gets this one.
  const ctx = context2d(canvas);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size.width, size.height);
  // A canvas too big for the device reads back empty and ignores every call.
  if (ctx.getImageData(size.width - 1, size.height - 1, 1, 1).data[0] !== 255) {
    releaseCanvas(canvas);
    throw new Error(
      `Page ${page.pageNumber} is too large to render at this quality (${size.width}×${size.height}). Try a lower resolution.`,
    );
  }
  const task = page.render({
    canvas,
    viewport,
    transform: [size.width / viewport.width, 0, 0, size.height / viewport.height, 0, 0],
  });
  const onAbort = () => task.cancel();
  signal?.addEventListener("abort", onAbort);
  try {
    await task.promise;
    throwIfAborted(signal);
    return canvas;
  } catch (e) {
    releaseCanvas(canvas);
    // pdf.js reports a cancel as its own exception type.
    throw signal?.aborted ? abortError() : e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    page.cleanup();
  }
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Paint the covers, then read every covered pixel back. A canvas that failed to
 * allocate, or a context left in some odd state by the renderer, accepts drawing
 * calls and does nothing — and the only way to know is to look.
 */
export function paintBoxes(
  canvas: HTMLCanvasElement,
  boxes: readonly RedactBox[],
  pageNumber: number,
): void {
  const ctx = context2d(canvas);
  const rects = boxes.map((box) => boxToPixels(box, canvas));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "#000000";
  for (const r of rects) ctx.fillRect(r.left, r.top, r.width, r.height);
  ctx.restore();

  for (const r of rects) {
    const { data } = ctx.getImageData(r.left, r.top, r.width, r.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 0 || data[i + 3] !== 255) {
        throw new Error(
          `A box on page ${pageNumber} could not be painted, so no file was made. Try a lower resolution.`,
        );
      }
    }
  }
}

/**
 * Open the finished file the way a reader would and check it is only pictures.
 * The build above cannot produce anything else, so this guards against a future
 * change to it rather than against today's code.
 */
async function assertOnlyImages(bytes: Uint8Array, pageCount: number): Promise<void> {
  const failed = () =>
    new Error("The finished file did not pass the redaction check, so it was discarded.");
  const doc = await loadPdfjsDocument(bytes);
  try {
    if (doc.numPages !== pageCount) throw failed();
    for (let n = 1; n <= pageCount; n++) {
      const page = await doc.getPage(n);
      const [text, annotations] = await Promise.all([page.getTextContent(), page.getAnnotations()]);
      page.cleanup();
      if (text.items.length > 0 || annotations.length > 0) throw failed();
    }
  } finally {
    await doc.loadingTask.destroy();
  }
}

export async function redactPdf(
  file: File,
  { boxes, dpi }: RedactPdfOptions,
  { onProgress, signal }: ProcessingContext = {},
): Promise<RedactPdfResult> {
  throwIfAborted(signal);
  const source = await loadPdfjsDocument(await file.arrayBuffer());
  try {
    const pageCount = source.numPages;
    assertBoxes(boxes, pageCount);

    // `updateMetadata: false` keeps pdf-lib from adding its own producer and dates.
    const output = await PDFDocument.create({ updateMetadata: false });
    const reducedPages: RedactPdfResult["reducedPages"] = [];

    // One page at a time: a 300 DPI page is ~35 MB of pixels.
    for (let n = 1; n <= pageCount; n++) {
      throwIfAborted(signal);
      const page = await source.getPage(n);
      // Scale 1 is the page as displayed: /Rotate, crop box and UserUnit applied.
      const { width, height } = page.getViewport({ scale: 1 });
      const size = rasterSize(width, height, dpi);
      if (size.reduced) reducedPages.push({ page: n, dpi: size.dpi });

      const canvas = await renderPageExactly(page, size, signal);
      let jpeg: Uint8Array;
      try {
        paintBoxes(
          canvas,
          boxes.filter((b) => b.page === n),
          n,
        );
        const blob = await encodePageCanvas(canvas, n, "image/jpeg", JPEG_QUALITY);
        jpeg = new Uint8Array(await blob.arrayBuffer());
      } finally {
        releaseCanvas(canvas);
      }
      throwIfAborted(signal);
      const image = await output.embedJpg(jpeg);
      const sheet = output.addPage([width, height]);
      sheet.drawImage(image, { x: 0, y: 0, width, height });
      // pdf-lib gives every page it draws on an empty annotation list.
      sheet.node.delete(PDFName.of("Annots"));
      onProgress?.((n / pageCount) * 95);
    }

    const bytes = await output.save();
    throwIfAborted(signal);
    await assertOnlyImages(bytes, pageCount);
    throwIfAborted(signal);
    onProgress?.(100);

    const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
    return {
      blob,
      fileName: `${file.name.replace(/\.pdf$/i, "")}-redacted.pdf`,
      originalSize: file.size,
      newSize: blob.size,
      pageCount,
      reducedPages,
    };
  } finally {
    await source.loadingTask.destroy();
  }
}
