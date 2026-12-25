import { canvasToBlob, loadImage } from "./canvas-utils";
import { decodeRaster, isSvg } from "@/lib/workers/raster-client";
import { fileFirstFrameWarning } from "./image-frames";

/** Turning a file the browser cannot simply decode into something it can. */

/**
 * Draw an SVG once, for the image worker: only the page's <img> can read one.
 *
 * A drawing without width/height has no size of its own and the browser makes
 * one up (300×150), so its viewBox decides instead.
 */
export async function rasteriseSvg(file: File): Promise<ImageBitmap> {
  const img = await loadImage(new Blob([await file.arrayBuffer()], { type: "image/svg+xml" }));
  let { naturalWidth: width, naturalHeight: height } = img;
  const declared = svgFallbackSize(await file.text());
  if (declared && (!declared.explicit || width === 0 || height === 0)) {
    ({ width, height } = declared);
  }
  if (width === 0 || height === 0) throw new Error("Could not determine the image's dimensions");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context not available");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);
  return createImageBitmap(canvas);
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
  const raster = await decodeRaster(file);
  if (raster) return { blob: await pixelsToPng(raster.pixels), warnings: raster.warnings };

  // SVG — wrap in blob with correct MIME so <img> can decode it
  if (isSvg(file)) {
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
