/// <reference lib="webworker" />
import { captureFrames, encodeGif, probeClip, transcodeClip } from "@/lib/tools/video-engine";
import type { PoolWorkerRequest, PoolWorkerResponse } from "./pool";
import type { VideoJob } from "./video-protocol";

/**
 * Pool worker for everything that decodes video frames.
 *
 * Import ONLY video-engine.ts here. The tools in `lib/tools/video-*.ts` import
 * video-client.ts, which names this worker's URL, so importing one of them
 * would put this worker inside its own bundle.
 *
 * There is no cancel message: the pool terminates the worker, which is also
 * what frees the hardware decoder and encoder.
 */

declare const self: DedicatedWorkerGlobalScope;

function run(job: VideoJob, onProgress: (value: number) => void): Promise<unknown> {
  switch (job.op) {
    case "probe":
      return probeClip(job.file);
    case "transcode":
      return transcodeClip(job.file, job.settings, onProgress);
    case "gif":
      return encodeGif(job.file, job.settings, onProgress);
    case "frames":
      return captureFrames(job.file, job.settings, onProgress);
  }
}

/** The finished file is handed over, not copied. */
function transferable(result: unknown): Transferable[] {
  if (result instanceof ArrayBuffer) return [result];
  const bytes = (result as { bytes?: unknown } | null)?.bytes;
  return bytes instanceof ArrayBuffer ? [bytes] : [];
}

self.onmessage = async (event: MessageEvent<PoolWorkerRequest>) => {
  const { id, payload } = event.data;
  let last = -1;
  try {
    const result = await run(payload as VideoJob, (value) => {
      // One message per whole percent, not one per frame.
      const rounded = Math.floor(value);
      if (rounded === last) return;
      last = rounded;
      self.postMessage({ id, type: "progress", value: rounded } satisfies PoolWorkerResponse);
    });
    self.postMessage(
      { id, type: "done", result } satisfies PoolWorkerResponse,
      transferable(result),
    );
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      message: err instanceof Error ? err.message : "Video processing failed",
    } satisfies PoolWorkerResponse);
  }
};
