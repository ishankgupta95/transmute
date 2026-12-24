/// <reference lib="webworker" />
import { decodeRasterHere, tiffPagesForPdf } from "@/lib/tools/raster-decode";
import type { PoolWorkerRequest, PoolWorkerResponse } from "./pool";
import type { RasterJob, RasterPixels } from "./raster-protocol";

/**
 * HEIC and TIFF decoding. A 12 MP iPhone photo takes about half a second of
 * solid work, which used to freeze the page once per photo.
 *
 * Built as a CLASSIC script (scripts/build-workers.mjs): libheif only reaches
 * the global scope through `importScripts`, which module workers do not have.
 */

declare const self: DedicatedWorkerGlobalScope;

// utif2 looks for an optional helper on `window` when it converts CMYK.
(self as unknown as { window: unknown }).window = self;

self.onmessage = async (event: MessageEvent<PoolWorkerRequest>) => {
  const { id } = event.data;
  const job = event.data.payload as RasterJob;
  try {
    if (job.op === "decode") {
      const { pixels, warnings } = await decodeRasterHere(job.blob, job.kind);
      const rgba = pixels.data.buffer as ArrayBuffer;
      const result: RasterPixels = { width: pixels.width, height: pixels.height, rgba, warnings };
      self.postMessage({ id, type: "done", result } satisfies PoolWorkerResponse, [rgba]);
    } else {
      const pages = await tiffPagesForPdf(job.blob);
      self.postMessage(
        { id, type: "done", result: pages } satisfies PoolWorkerResponse,
        pages.map((page) => page.bytes.buffer as ArrayBuffer),
      );
    }
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      message: err instanceof Error ? err.message : "Could not decode this image",
    } satisfies PoolWorkerResponse);
  }
};
