import type { ProcessingContext } from "@/hooks/useFileProcessor";
import { OPUS_SOUND_WARNING } from "@/lib/utils/webcodecs-support";
import { WorkerPool } from "./pool";
import type {
  CapturedFrame,
  FramesSettings,
  GifSettings,
  TranscodedClip,
  TranscodeSettings,
  VideoJob,
  VideoProbe,
} from "./video-protocol";

/**
 * Main-thread client for the video worker.
 *
 * One worker, because one job already keeps the machine's decoder and encoder
 * busy. A `File` crosses as a handle: the worker reads it from disk in slices,
 * so the clip is never held in memory whole.
 */

let pool: WorkerPool | null = null;

function run<T>(job: VideoJob, { signal, onProgress }: ProcessingContext): Promise<T> {
  pool ??= new WorkerPool({
    // Pre-bundled by scripts/build-workers.mjs — see image-client.ts.
    createWorker: () =>
      new Worker(`${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/workers/video.worker.js`, {
        type: "module",
      }),
    maxWorkers: 1,
  });
  return pool.run<T>(job, { signal, onProgress });
}

/** Read what the clip is. Rejects with a plain sentence when it can't be opened. */
export function probeVideo(file: File, ctx: ProcessingContext = {}): Promise<VideoProbe> {
  return run({ op: "probe", file }, { signal: ctx.signal });
}

/**
 * Re-encode to an H.264 MP4, with AAC sound where the browser can write it.
 * `warnings` says so when it could not.
 */
export async function transcodeVideo(
  file: File,
  settings: TranscodeSettings,
  ctx: ProcessingContext = {},
): Promise<{ blob: Blob; warnings: string[] }> {
  const { bytes, sound } = await run<TranscodedClip>({ op: "transcode", file, settings }, ctx);
  return {
    blob: new Blob([bytes], { type: "video/mp4" }),
    warnings: sound === "opus" ? [OPUS_SOUND_WARNING] : [],
  };
}

export async function videoFramesToGif(
  file: File,
  settings: GifSettings,
  ctx: ProcessingContext = {},
): Promise<Blob> {
  const bytes = await run<ArrayBuffer>({ op: "gif", file, settings }, ctx);
  return new Blob([bytes], { type: "image/gif" });
}

/** The distinct pictures showing at `times`. Fewer than asked when moments share one. */
export function captureVideoFrames(
  file: File,
  settings: FramesSettings,
  ctx: ProcessingContext = {},
): Promise<CapturedFrame[]> {
  return run({ op: "frames", file, settings }, ctx);
}
