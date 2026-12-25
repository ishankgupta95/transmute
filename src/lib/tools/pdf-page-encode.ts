/**
 * Turning decoded pixels into something a PDF can embed.
 *
 * Shared by the page (images-to-pdf-prep.ts) and the raster worker, so it must
 * not assume a DOM.
 */

/** The only two byte formats pdf-lib can embed. */
export type PreparedPageType = "image/jpeg" | "image/png";

export interface PreparedPage {
  bytes: Uint8Array;
  type: PreparedPageType;
}

/** Encoder quality for opaque re-encoded pages. Stated in the page copy. */
export const PDF_JPEG_QUALITY = 0.92;

/** True when any pixel of an RGBA buffer is not fully opaque. */
export function rgbaHasTransparency(rgba: Uint8Array | Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 255) return true;
  }
  return false;
}

/**
 * Transparent pages become PNG, opaque ones JPEG at 0.92: a 12 MP photo
 * repacked as PNG would balloon the PDF for no visible gain.
 */
export async function encodePageForPdf(pixels: ImageData): Promise<PreparedPage> {
  const type: PreparedPageType = rgbaHasTransparency(pixels.data) ? "image/png" : "image/jpeg";
  const quality = type === "image/jpeg" ? PDF_JPEG_QUALITY : undefined;
  let blob: Blob;
  if (typeof document === "undefined") {
    const canvas = new OffscreenCanvas(pixels.width, pixels.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context not available");
    ctx.putImageData(pixels, 0, 0);
    blob = await canvas.convertToBlob({ type, quality });
  } else {
    const { canvasToBlob } = await import("./canvas-utils");
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context not available");
    ctx.putImageData(pixels, 0, 0);
    blob = await canvasToBlob(canvas, type, quality);
  }
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type };
}
