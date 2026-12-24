import { decodeRaster, decodeTiffPages } from "@/lib/workers/raster-client";
import { toDecodableSource } from "./image-convert";
import { encodePageForPdf, type PreparedPage } from "./pdf-page-encode";

export { PDF_JPEG_QUALITY, rgbaHasTransparency } from "./pdf-page-encode";
export type { PreparedPage, PreparedPageType } from "./pdf-page-encode";

/**
 * Per-file preparation for the images→PDF family (images-to-pdf and its
 * format children: jpg/png/heic/webp/tiff-to-pdf).
 *
 * The engine (`imagesToPdf` in pdf-engine-core, pdf-lib) embeds exactly two
 * byte formats — JPEG via `embedJpg` and PNG via `embedPng` — so anything
 * else must be decoded and re-encoded before it reaches the worker. This
 * module runs at ADD time on the main thread: page counts and frame warnings
 * land on the assembly strip before Create PDF is pressed, and a corrupt file
 * is refused at the door instead of failing the whole assembly later.
 *
 * What is deliberately NOT re-encoded: JPEG and PNG bytes pass through
 * untouched — the tool's "JPG data is embedded byte-for-byte" claim rests on
 * this function never opening them. Magic bytes decide, not filenames: a PNG
 * wearing a .jpg name still passes through as a PNG.
 *
 * Re-encode policy for everything else (TIFF pages, WebP, HEIC, and any
 * other decodable source): pages carrying any transparent pixel become PNG
 * (PDF viewers composite the transparency over the white page); fully opaque
 * pages become JPEG at quality 0.92 — a 12 MP photo repacked as PNG would
 * balloon the PDF for no visual gain.
 *
 * Main-thread only: it reaches the DOM through image-convert.ts. HEIC and TIFF
 * decode in workers/raster.worker.ts.
 */

export interface PreparedImage {
  /** One entry per output PDF page — a 3-page TIFF prepares 3 pages. */
  pages: PreparedPage[];
  /** User-facing notices (animated WebP/GIF flattened to frame 0). */
  warnings: string[];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Byte sniff for the three formats this module routes on. Exported for unit
 * tests — names and MIME types lie, magic numbers don't.
 */
export function sniffImageKind(bytes: Uint8Array): "jpeg" | "png" | "tiff" | "other" {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg";
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return "png";
  if (bytes.length >= 4) {
    const littleEndian =
      bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
    const bigEndian =
      bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
    if (littleEndian || bigEndian) return "tiff";
  }
  return "other";
}

/**
 * Bit depth from a PNG's IHDR (always the first chunk: 8-byte signature,
 * 8-byte chunk header, then width/height/depth at data offsets 0/4/8).
 * Exported for unit tests.
 */
export function pngBitDepth(bytes: Uint8Array): number | null {
  return bytes.length > 24 ? bytes[24] : null;
}

/**
 * Prepare one file for `imagesToPdf`: passthrough for JPEG/PNG, one prepared
 * page per TIFF page, decode-and-re-encode for everything else. Throws a
 * per-file error naming the file when the bytes cannot be decoded.
 */
export async function prepareForPdf(file: File): Promise<PreparedImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());

  switch (sniffImageKind(bytes)) {
    case "jpeg":
      return { pages: [{ bytes, type: "image/jpeg" }], warnings: [] };
    case "png":
      return {
        pages: [{ bytes, type: "image/png" }],
        // PDF stores 8 bits per channel; pdf-lib's PNG decoder truncates
        // 16-bit samples to their high byte. Rare, but never silent.
        warnings:
          pngBitDepth(bytes) === 16
            ? ["This PNG uses 16-bit color — PDF stores 8 bits per channel, so it was reduced to 8-bit."]
            : [],
      };
    case "tiff":
      return { pages: await decoded(file, () => decodeTiffPages(file)), warnings: [] };
    default:
      return prepareViaDecode(file);
  }
}

function undecodableError(file: File): Error {
  return new Error(
    `Could not read ${file.name} — the file appears to be corrupt or is not a supported image.`,
  );
}

/**
 * Run a decode, naming the file when its bytes are at fault. A decoder that
 * could not be downloaded is a different problem and keeps its own message.
 */
async function decoded<T>(file: File, decode: () => Promise<T>): Promise<T> {
  try {
    return await decode();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Could not load")) throw err;
    throw undecodableError(file);
  }
}

/**
 * WebP, HEIC, and anything else the platform can decode. Animated GIF/WebP
 * sources carry the frame-0 warning that `toDecodableSource` sniffed: the
 * decode below keeps only frame 0, and the notice is what keeps that honest.
 */
async function prepareViaDecode(file: File): Promise<PreparedImage> {
  const raster = await decoded(file, () => decodeRaster(file));
  if (raster) return { pages: [await encodePageForPdf(raster.pixels)], warnings: raster.warnings };

  const source = await decoded(file, () => toDecodableSource(file));
  const bitmap = await decoded(file, () => createImageBitmap(source.blob));
  try {
    if (bitmap.width === 0 || bitmap.height === 0) throw undecodableError(file);

    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D context not available");
    ctx.drawImage(bitmap, 0, 0);

    // Every pixel is checked for alpha: a wrong "opaque" verdict would flatten
    // real transparency onto a JPEG's black background.
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { pages: [await encodePageForPdf(pixels)], warnings: source.warnings };
  } finally {
    bitmap.close();
  }
}
