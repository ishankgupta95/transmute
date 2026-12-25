import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { probeVideo, videoFramesToGif } from "@/lib/workers/video-client";

export interface VideoToGifOptions {
  startTime: number;
  endTime: number;
  fps: number;
  width: number;
}

/**
 * Convert a video clip to an animated GIF. Decoding and gifenc both run in the
 * video worker, so a long clip does not freeze the page.
 */
export async function videoToGif(
  file: File,
  options: VideoToGifOptions,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  const { onProgress, signal } = ctx;
  const { startTime, endTime, fps, width } = options;
  throwIfAborted(signal);

  // A zero-length selection used to walk zero frames and still "succeed",
  // handing the user a 1-byte file named *.gif.
  if (!(endTime - startTime > 0)) {
    throw new Error("Select a clip longer than zero seconds.");
  }

  const source = await probeVideo(file, { signal });
  // The sound often outlasts the picture. Holding the last frame for that
  // difference would put a hitch in every loop of the GIF.
  const to = Math.min(endTime, source.pictureEndSeconds);
  if (!(to > startTime)) throw new Error("No frames were captured from this clip.");

  const blob = await videoFramesToGif(
    file,
    {
      from: startTime,
      to,
      fps,
      width,
      height: Math.max(1, Math.round((source.height * width) / source.width)),
    },
    ctx,
  );
  onProgress?.(100);

  return {
    blob,
    fileName: `${file.name.replace(/\.[^.]+$/, "")}.gif`,
    originalSize: file.size,
    newSize: blob.size,
  };
}
