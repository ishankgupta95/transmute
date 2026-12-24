import type { ProcessedResult } from "@/hooks/useFileProcessor";
import { canvasToBlob, fillBackground, loadImage, mimeSupportsAlpha } from "./canvas-utils";
import { decodeRaster } from "@/lib/workers/raster-client";
import { fileFirstFrameWarning } from "./image-frames";

/**
 * BMP is deliberately absent as a *target*: `canvas.toBlob` is only required to
 * support PNG and silently falls back to it for any type the browser can't
 * encode, so asking for `image/bmp` produced PNG bytes wearing a `.bmp` name.
 * It remains a perfectly good *source* format — the browser decodes it fine.
 */
export interface ImageConvertOptions {
  targetFormat: "jpeg" | "png" | "webp";
  quality: number; // 0–1
  width?: number;
  height?: number;
}

/**
 * Convert an image file to the target format using Canvas API.
 * Handles HEIC (via libheif-js), TIFF (via tiff.ts), SVG, and all
 * browser-native formats.
 */
export async function convertImage(
  file: File,
  options: ImageConvertOptions,
): Promise<ProcessedResult> {
  const { targetFormat, quality, width, height } = options;
  const mimeType = `image/${targetFormat}`;

  // Get a decodable blob — special handling for HEIC and TIFF. Warnings ride
  // along: a multi-page TIFF or animated GIF/WebP loses everything past its
  // first raster here, and the result must say so.
  const { blob: decodableBlob, warnings } = await toDecodableSource(file);

  // Load into an HTMLImageElement
  const img = await loadImage(decodableBlob);

  // Determine output dimensions. An SVG without width/height attributes has
  // no intrinsic size — Firefox reports naturalWidth 0 and Chromium invents
  // the CSS replaced-element default (300×150), so the old code produced a
  // 0×0 or 300×150 PNG regardless of the drawing. When the document itself
  // declares no size, its viewBox (scaled to a usable raster) wins over
  // whatever the UA made up.
  let intrinsicWidth = img.naturalWidth;
  let intrinsicHeight = img.naturalHeight;
  if (isSvgSource(file)) {
    const fallback = svgFallbackSize(await file.text());
    if (fallback && (!fallback.explicit || intrinsicWidth === 0 || intrinsicHeight === 0)) {
      intrinsicWidth = fallback.width;
      intrinsicHeight = fallback.height;
    }
  }
  if (intrinsicWidth === 0 || intrinsicHeight === 0) {
    throw new Error("Could not determine the image's dimensions");
  }

  const outWidth = width ?? intrinsicWidth;
  const outHeight = height ?? intrinsicHeight;

  // Draw to canvas and export
  const canvas = document.createElement("canvas");
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context not available");
  // JPEG/BMP have no alpha channel: paint white first so transparent regions
  // flatten to white instead of black.
  if (!mimeSupportsAlpha(mimeType)) fillBackground(ctx, outWidth, outHeight);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, outWidth, outHeight);

  const blob = await canvasToBlob(canvas, mimeType, quality);
  // The trap this file's own header records, applied to this file's own
  // encode: `toBlob` silently serialises PNG for a type the browser cannot
  // write, and the Blob's type is the encoder saying which it produced. WebKit
  // is the live case for WebP, so svg-to-webp handed back 42 KB of PNG named
  // `.webp` — the same lie the `.bmp` target was removed for. The message is
  // the one image-edit.ts:112 and image.worker.ts's edit op already ship.
  if (blob.type && blob.type !== mimeType) {
    throw new Error(`This browser cannot write ${targetFormat.toUpperCase()} images.`);
  }
  const ext = targetFormat === "jpeg" ? "jpg" : targetFormat;
  const baseName = file.name.replace(/\.[^.]+$/, "");

  return {
    blob,
    fileName: `${baseName}.${ext}`,
    originalSize: file.size,
    newSize: blob.size,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

function isSvgSource(file: File): boolean {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return ext === "svg" || file.type === "image/svg+xml";
}

/**
 * Raster size for an SVG. `explicit: true` means the document declares its
 * own width/height (returned as-is — the browser's naturalWidth agrees, and
 * an author-chosen 240px SVG must not be inflated). `explicit: false` means
 * the size came from the viewBox, scaled so the longest edge is 1024 px —
 * a viewBox of 24×24 units would otherwise rasterise into an unusable
 * thumbnail. Exported for unit tests.
 */
export function svgFallbackSize(
  svgText: string,
): { width: number; height: number; explicit: boolean } | null {
  const attr = (name: string): number | null => {
    const m = svgText.match(new RegExp(`<svg[^>]*\\s${name}="([0-9.]+)(?:px)?"`, "i"));
    return m ? Number(m[1]) : null;
  };
  const w = attr("width");
  const h = attr("height");
  if (w && h && Number.isFinite(w) && Number.isFinite(h)) {
    return { width: Math.round(w), height: Math.round(h), explicit: true };
  }
  const vb = svgText.match(
    /<svg[^>]*\sviewBox="[\s]*([-0-9.]+)[ ,]+([-0-9.]+)[ ,]+([0-9.]+)[ ,]+([0-9.]+)/i,
  );
  if (!vb) return null;
  const vw = Number(vb[3]);
  const vh = Number(vb[4]);
  if (!vw || !vh || !Number.isFinite(vw) || !Number.isFinite(vh)) return null;
  const scale = Math.max(1, 1024 / Math.max(vw, vh));
  return { width: Math.round(vw * scale), height: Math.round(vh * scale), explicit: false };
}

/** A pre-decoded source plus any notices generated while producing it. */
export interface DecodableSource {
  blob: Blob;
  /** User-facing notices (multi-page TIFF, animated GIF/WebP flattened). */
  warnings: string[];
}

/** Always PNG: a JPEG here would flatten a transparent HEIC onto black. */
async function pixelsToPng(pixels: ImageData): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context not available");
  ctx.putImageData(pixels, 0, 0);
  return await canvasToBlob(canvas, "image/png", 1);
}

/**
 * Return a blob the browser's <img> can decode, plus warnings about what the
 * pre-decode dropped. HEIC/HEIF and TIFF are pre-decoded to PNG; SVG is
 * re-wrapped with the right MIME; everything else is returned as-is (with an
 * animated GIF/WebP sniff — the eventual <img>/createImageBitmap decode keeps
 * only frame 0 and says nothing).
 */
export async function toDecodableSource(file: File): Promise<DecodableSource> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";

  const raster = await decodeRaster(file);
  if (raster) return { blob: await pixelsToPng(raster.pixels), warnings: raster.warnings };

  // SVG — wrap in blob with correct MIME so <img> can decode it
  if (ext === "svg" || file.type === "image/svg+xml") {
    return {
      blob: new Blob([await file.arrayBuffer()], { type: "image/svg+xml" }),
      warnings: [],
    };
  }

  // Everything else (JPEG, PNG, WebP, BMP, AVIF, GIF) — browser decodes natively
  const warning = await fileFirstFrameWarning(file);
  return { blob: file, warnings: warning ? [warning] : [] };
}

/** Back-compat wrapper for callers that only need the pixels (exif-viewer). */
export async function toDecodableBlob(file: File): Promise<Blob> {
  return (await toDecodableSource(file)).blob;
}

/**
 * Name an output from the format the encoder ACTUALLY wrote.
 *
 * `canvas.toBlob` substitutes PNG for a type it cannot encode rather than
 * failing (the trap recorded at the top of this file), and WebKit is the live
 * case for WebP. `convertImage` above turns that mismatch into a refusal,
 * because there the format is the user's explicit choice. The compressor and
 * the resizer are the other half of the same split: they CHOOSE the format
 * themselves as an alpha-safe default, so the honest response is to follow the
 * encoder and name the file for what is really in it, not to refuse a request
 * the user never made.
 *
 * The worker holds its own copy of this (`image.worker.ts`), for the same
 * reason it holds its own copy of every other canvas helper: it cannot import
 * this module, which reaches the DOM through `canvas-utils.ts`. The two are
 * the documented dual-pipeline duplication, not an oversight.
 *
 * An empty `blob.type` — no opinion from the encoder — leaves the request
 * standing.
 */
export function writtenFormat(
  blob: Blob,
  requestedMime: string,
  requestedExt: string,
): { mime: string; ext: string } {
  if (!blob.type || blob.type === requestedMime) {
    return { mime: requestedMime, ext: requestedExt };
  }
  const ext = blob.type === "image/jpeg" ? "jpg" : blob.type.replace("image/", "");
  return { mime: blob.type, ext };
}
