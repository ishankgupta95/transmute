import type { RasterKind } from "@/lib/tools/raster-decode";
import type { PreparedPage } from "@/lib/tools/pdf-page-encode";

/** Types only: shared by raster-client.ts (page) and raster.worker.ts. */
export type RasterJob =
  | { op: "decode"; kind: RasterKind; blob: Blob }
  /** Every page of a TIFF, already encoded for a PDF. */
  | { op: "tiff-pages"; blob: Blob };

export interface RasterPixels {
  width: number;
  height: number;
  rgba: ArrayBuffer;
  warnings: string[];
}

export type RasterPages = PreparedPage[];
