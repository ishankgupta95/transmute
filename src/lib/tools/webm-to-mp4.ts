import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { UNDECODABLE_AUDIO_WARNING } from "@/lib/utils/webcodecs-support";
import { probeVideo, transcodeVideo } from "@/lib/workers/video-client";
import { assertWebCodecsSupported } from "./video-utils";

const VIDEO_BITRATE = 5_000_000;
const AUDIO_BITRATE = 128_000;
/** Longest side of the output. Bigger recordings are scaled down to it. */
const MAX_SIDE = 1920;

/** H.264 has no odd dimensions. Rounds up, so no edge is cropped. */
const even = (n: number) => n + (n % 2);

/** Convert WebM to an H.264/AAC MP4. The work happens in the video worker. */
export async function webmToMp4(
  file: File,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  const { onProgress, signal } = ctx;
  throwIfAborted(signal);
  assertWebCodecsSupported();

  const source = await probeVideo(file, { signal });
  const scale = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const { blob, warnings } = await transcodeVideo(
    file,
    {
      from: 0,
      to: source.durationSeconds,
      width: even(Math.round(source.width * scale)),
      height: even(Math.round(source.height * scale)),
      videoBitrate: VIDEO_BITRATE,
      audioBitrate: source.audio === "decodable" ? AUDIO_BITRATE : null,
      fps: source.fps,
      maxFps: null,
    },
    ctx,
  );
  if (source.audio === "undecodable") warnings.push(UNDECODABLE_AUDIO_WARNING);
  onProgress?.(100);

  return {
    blob,
    fileName: `${file.name.replace(/\.[^.]+$/, "")}.mp4`,
    originalSize: file.size,
    newSize: blob.size,
    ...(warnings.length ? { warnings } : {}),
  };
}
