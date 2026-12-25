import type { DecodedRaster, RasterKind } from "@/lib/tools/raster-decode";
import type { PreparedPage } from "@/lib/tools/pdf-page-encode";
import { DEFAULT_MAX_WORKERS, WorkerPool } from "./pool";
import type { RasterJob, RasterPages, RasterPixels } from "./raster-protocol";

/** HEIC and TIFF decoding off the page. See raster.worker.ts. */

let pool: WorkerPool | null = null;

function getRasterPool(): WorkerPool {
  pool ??= new WorkerPool({
    // No `type: "module"`: this one is a classic script on purpose.
    createWorker: () =>
      new Worker(`${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/workers/raster.worker.js`),
    maxWorkers: DEFAULT_MAX_WORKERS,
  });
  return pool;
}

/** Which decoder a file needs, or null when the browser opens it itself. */
export function rasterKind(file: { name: string; type: string }): RasterKind | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "heic" || ext === "heif" || file.type === "image/heic" || file.type === "image/heif") {
    return "heic";
  }
  if (ext === "tiff" || ext === "tif" || file.type === "image/tiff") return "tiff";
  return null;
}

/** Only the page's <img> can read an SVG; see rasteriseSvg. */
export function isSvg(file: { name: string; type: string }): boolean {
  return /\.svg$/i.test(file.name) || file.type === "image/svg+xml";
}

/**
 * Peak memory of one decode. HEVC packs a photo about 25:1 against its RGBA,
 * and the decoder holds its own copy of the picture beside ours.
 */
function decodeBytes(file: Blob, kind: RasterKind): number {
  return file.size * (kind === "heic" ? 50 : 8) + 16 * 1024 * 1024;
}

/** Decode a HEIC or TIFF to pixels; null when the browser opens the file itself. */
export async function decodeRaster(file: File, signal?: AbortSignal): Promise<DecodedRaster | null> {
  const kind = rasterKind(file);
  if (!kind) return null;
  if (typeof Worker === "undefined") {
    const { decodeRasterHere } = await import("@/lib/tools/raster-decode");
    return decodeRasterHere(file, kind);
  }
  const { width, height, rgba, warnings } = await getRasterPool().run<RasterPixels>(
    { op: "decode", kind, blob: file } satisfies RasterJob,
    { memoryBytes: decodeBytes(file, kind), signal },
  );
  return { pixels: new ImageData(new Uint8ClampedArray(rgba), width, height), warnings };
}

/** Every page of a TIFF, encoded for a PDF. */
export async function decodeTiffPages(file: File): Promise<PreparedPage[]> {
  if (typeof Worker === "undefined") {
    const { tiffPagesForPdf } = await import("@/lib/tools/raster-decode");
    return tiffPagesForPdf(file);
  }
  return getRasterPool().run<RasterPages>({ op: "tiff-pages", blob: file } satisfies RasterJob, {
    memoryBytes: decodeBytes(file, "tiff"),
  });
}
