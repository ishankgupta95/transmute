/*
  Frame extraction: /video-to-images (many frames, zipped) and /video-thumbnail
  (one frame, at a time the user picks).

  Frames are decoded and written as PNG/JPEG/WebP in the video worker
  (`video-engine.ts`), with no FFmpeg and its 10 MB download. This module plans
  which moments to save, and names, counts and zips what comes back.

  THE THING THIS FILE IS MOST CAREFUL ABOUT is that the number of frames the
  user gets back is never quietly smaller than the number they asked for. Three
  separate things can shrink a run — the `maxFrames` ceiling, an interval finer
  than the source's own frame period, and a clip that ends before the last
  planned moment is presented — and all three are reported: the first through
  `capped` / `requestedFrames`, the other two through `warnings`.
*/

import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { captureVideoFrames, probeVideo } from "@/lib/workers/video-client";

export type FrameImageFormat = "png" | "jpeg" | "webp";

export interface ExtractFramesOptions {
  mode: "every-n-seconds" | "count";
  /** mode "every-n-seconds" */
  intervalSeconds?: number;
  /** mode "count" */
  frameCount?: number;
  format: FrameImageFormat;
  /** 0..1, lossy formats only. Ignored by the browser for PNG. */
  quality?: number;
  /**
   * Hard ceiling on how many frames one run may produce. NOT a suggestion and
   * never silent: when it bites, `capped` is true and the UI says so with the
   * number it stopped at.
   */
  maxFrames: number;
}

export interface ExtractedFrame {
  /** 1-based, and the same number that appears in `fileName`. */
  index: number;
  /**
   * When the saved picture actually came from, in seconds. This is the
   * presented frame's own timestamp, NOT the moment the plan asked for — the
   * two differ by up to one frame period, and the filename carries this one.
   */
  timeSeconds: number;
  blob: Blob;
  fileName: string;
}

export interface ExtractFramesResult extends ProcessedResult {
  /** Every frame, in order. `blob` on the result is the ZIP of all of them. */
  frames: ExtractedFrame[];
  /** How many frames the settings asked for BEFORE `maxFrames` was applied. */
  requestedFrames: number;
  /** TRUE when `maxFrames` capped the run — the UI MUST say so. */
  capped: boolean;
  durationSeconds: number;
}

export interface ThumbnailOptions {
  timeSeconds: number;
  format: FrameImageFormat;
  quality?: number;
  /** Output width in pixels. Absent, or wider than the source, keeps the source size. */
  width?: number;
}

export interface ThumbnailResult extends ProcessedResult {
  /** The frame's REAL timestamp. A seek lands on a decodable frame, not on the number asked for. */
  timeSeconds: number;
  /** The size actually written, after clamping `width` against the source. */
  width: number;
  height: number;
}

/**
 * The ceiling both `/video-to-images` and this module default to.
 *
 * 300 is a product decision, not a measured limit: every frame is held in the
 * tab as its own encoded blob until the ZIP is built, and PNG is lossless, so
 * a long run at source resolution is the case that runs a tab out of memory.
 * The number is exported so the page's copy and the engine's ceiling are one
 * value, and a run that hits it stops loudly rather than truncating.
 */
export const DEFAULT_MAX_FRAMES = 300;

const MIME_BY_FRAME_FORMAT: Record<FrameImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** Reverse of the above, for reading back what `toBlob` actually wrote. */
const FRAME_FORMAT_BY_MIME: Record<string, FrameImageFormat> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
};

/** `.jpg`, not `.jpeg` — matching the extension the PDF image tools already save. */
const EXTENSION_BY_FRAME_FORMAT: Record<FrameImageFormat, string> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
};

export const UNREADABLE_DURATION_MESSAGE =
  "Couldn't read how long this clip is, and frames can only be spaced out once its length is known. Converting it to MP4 first usually fixes this.";

/**
 * The sentence for a file the tab's own decoder will not open AT ALL — a
 * container it has no demuxer for, or a codec it cannot decode.
 *
 * Deliberately NOT `UNREADABLE_DURATION_MESSAGE`: that one blames the clip's
 * LENGTH, which is the wrong diagnosis for a file whose first byte the browser
 * refused. Both pages wire this to their `<video>`'s `error` event, because the
 * alternative — the only button greyed out with nothing on screen — is the
 * silent dead end these tools exist not to have.
 */
export const UNPLAYABLE_SOURCE_MESSAGE =
  "This browser could not open this video. Frames are taken with the browser's own decoder, so a container or codec it has no support for cannot be read on this page at all — convert the clip to MP4 first and it will open.";

/** Mirrors the same guard in video-to-gif.ts: an empty run must never look like a success. */
const NO_FRAMES_MESSAGE = "No frames were captured from this clip.";

const NO_THUMBNAIL_MESSAGE =
  "No frame was presented at that point in the clip, so there was nothing to save. Try a moment nearer the middle of the video.";

/* ── Planning ──────────────────────────────────────────────────────────── */

export interface FramePlan {
  /** The moments to capture at, in seconds, ascending. Already capped. */
  times: number[];
  /** How many frames the settings asked for BEFORE the ceiling was applied. */
  requestedFrames: number;
  /** TRUE when the ceiling cut the plan short. */
  capped: boolean;
}

/**
 * Turn a clip length and the user's settings into the exact list of moments to
 * capture at. Pure, and deliberately separate from the decode: the frame count
 * and the cap are the whole claim these pages make, so they are unit-testable
 * without a video element.
 *
 * "every-n-seconds" walks 0, i, 2i … while the moment is still inside the clip
 * — a 10 s clip at 1 s asks for 10 frames (0 s through 9 s), not 11: there is
 * no frame AT the end.
 *
 * "count" samples the MIDDLE of each equal slice, which is why 4 frames from a
 * 10 s clip land at 1.25 / 3.75 / 6.25 / 8.75 rather than at 0. Same reasoning
 * as `extractFilmstrip`: the first frame of a clip is very often a black
 * leader, and a set of thumbnails that opens on black is worth less than one
 * that does not.
 */
export function planFrameTimes(
  durationSeconds: number,
  options: ExtractFramesOptions,
): FramePlan {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(UNREADABLE_DURATION_MESSAGE);
  }
  const ceiling = Math.max(1, Math.floor(options.maxFrames));

  let step: number;
  let requestedFrames: number;
  if (options.mode === "every-n-seconds") {
    const interval = options.intervalSeconds ?? 0;
    if (!(interval > 0)) {
      throw new Error("Choose an interval longer than zero seconds.");
    }
    step = interval;
    requestedFrames = Math.max(1, Math.ceil(durationSeconds / interval));
  } else {
    const count = Math.floor(options.frameCount ?? 0);
    if (count < 1) {
      throw new Error("Ask for at least one frame.");
    }
    step = durationSeconds / count;
    requestedFrames = count;
  }

  const capped = requestedFrames > ceiling;
  const taken = capped ? ceiling : requestedFrames;

  const times: number[] = [];
  for (let i = 0; i < taken; i++) {
    const at = options.mode === "count" ? step * (i + 0.5) : step * i;
    times.push(Math.min(at, durationSeconds));
  }

  return {
    times,
    requestedFrames,
    capped,
  };
}

/**
 * The output size for a thumbnail. NEVER upscales: asking a 640-wide source
 * for a 1280-wide thumbnail returns 640, because the extra pixels would be
 * invented and the result rows would then be reporting a resolution the file
 * does not really carry.
 */
export function scaleThumbnail(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth?: number,
): { width: number; height: number } {
  if (!targetWidth || !(targetWidth > 0) || targetWidth >= sourceWidth) {
    return { width: sourceWidth, height: sourceHeight };
  }
  const width = Math.max(1, Math.round(targetWidth));
  return { width, height: Math.max(1, Math.round((sourceHeight * width) / sourceWidth)) };
}

/* ── Naming ────────────────────────────────────────────────────────────── */

/**
 * `3.5` → `00m03.500s`. Minutes are zero-padded to two, seconds to two with
 * three decimals, so every stamp in one run is the same width.
 *
 * Sorting is NOT this string's job — past 99 minutes the minute field grows and
 * string order would break. The zero-padded index in front of it is what keeps
 * a 300-file ZIP in order; the stamp is there so a frame can be found in the
 * source video without opening it.
 */
export function formatFrameTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${String(mins).padStart(2, "0")}m${secs.toFixed(3).padStart(6, "0")}s`;
}

/**
 * `frame-007-00m03.500s.png`.
 *
 * The index comes first and is zero-padded to the width of the run (three
 * digits minimum), because a ZIP of 300 files is read in whatever order the
 * unzipper sorts names — `frame-7` would land between `frame-69` and `frame-70`
 * and the strip would be shuffled. The timestamp follows so each file says
 * where in the video it came from.
 */
export function frameFileName(
  index: number,
  timeSeconds: number,
  totalFrames: number,
  format: FrameImageFormat,
): string {
  const pad = Math.max(3, String(Math.max(1, totalFrames)).length);
  return `frame-${String(index).padStart(pad, "0")}-${formatFrameTimestamp(timeSeconds)}.${EXTENSION_BY_FRAME_FORMAT[format]}`;
}

/** `holiday.mp4` → `holiday-frames.zip`, matching `report-images.zip` next door. */
export function framesZipName(sourceName: string): string {
  return `${sourceName.replace(/\.[^./]+$/, "")}-frames.zip`;
}

/** `holiday.mp4` at 3.5 s → `holiday-frame-00m03.500s.jpg`. */
export function thumbnailFileName(
  sourceName: string,
  timeSeconds: number,
  format: FrameImageFormat,
): string {
  const base = sourceName.replace(/\.[^./]+$/, "");
  return `${base}-frame-${formatFrameTimestamp(timeSeconds)}.${EXTENSION_BY_FRAME_FORMAT[format]}`;
}

/**
 * The one sentence the cap is announced with, so the engine and the page
 * cannot end up describing the same run differently. `null` when nothing was
 * capped — there is then nothing to say.
 */
export function frameCapNotice(result: ExtractFramesResult, maxFrames: number): string | null {
  if (!result.capped) return null;
  const last = result.frames[result.frames.length - 1];
  const covered = last ? formatFrameTimestamp(last.timeSeconds) : formatFrameTimestamp(0);
  return `These settings asked for ${result.requestedFrames} frames and this tool stops at ${maxFrames}. The ZIP holds ${result.frames.length} of them, covering the clip up to ${covered} of ${formatFrameTimestamp(result.durationSeconds)}. Nothing after that point was extracted — widen the interval, or trim the clip first, to cover the whole video.`;
}

/* ── The ZIP ───────────────────────────────────────────────────────────── */

/**
 * Bundle the frames into one archive.
 *
 * The dynamic `import("jszip")` specifier is copied verbatim from
 * `lib/utils/download.ts`, which is the repo's only non-outlier jszip use:
 * bare specifier, dynamic, `.default`, so the library code-splits out of every
 * page that never zips anything.
 *
 * This module zips in the engine rather than leaving it to `downloadFilesAsZip`
 * (the PDF tools' route) for one reason: a frame run is ALWAYS an archive, even
 * when it holds a single frame. `downloadFilesAsZip` hands over the bare file
 * at length 1, which would make the page's stated output name a lie in exactly
 * the case a user is least expecting it.
 */
export async function zipFrames(
  frames: readonly { fileName: string; blob: Blob }[],
): Promise<Blob> {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  for (const frame of frames) zip.file(frame.fileName, frame.blob);
  return zip.generateAsync({ type: "blob" });
}

/* ── The two entry points ──────────────────────────────────────────────── */

/**
 * What was really written. Per the HTML spec a canvas asked for a type it can't
 * write falls back to PNG and says so on the blob, so every filename follows
 * the blob: never PNG bytes named `.webp`.
 */
function writtenFormat(blob: Blob, asked: FrameImageFormat): FrameImageFormat {
  return FRAME_FORMAT_BY_MIME[blob.type] ?? asked;
}

function formatFallbackWarning(asked: FrameImageFormat, written: FrameImageFormat): string {
  return `This browser can't encode ${asked.toUpperCase()} from a canvas, so the frames were written as ${written.toUpperCase()} and named accordingly.`;
}

export async function extractVideoFrames(
  file: File,
  options: ExtractFramesOptions,
  ctx: ProcessingContext = {},
): Promise<ExtractFramesResult> {
  const { onProgress, signal } = ctx;
  throwIfAborted(signal);
  const source = await probeVideo(file, { signal });
  const plan = planFrameTimes(source.durationSeconds, options);

  /*
    A planned moment gets the picture a player shows at that moment. A clip's
    length is usually its AUDIO, which runs a little past the last picture, so
    a moment in that gap has no picture. It is reported as missing, not filled
    with a copy of the last frame under a time the clip has no picture at.
  */
  const times = plan.times.filter((t) => t < source.pictureEndSeconds);
  const captured =
    times.length === 0
      ? []
      : await captureVideoFrames(
          file,
          {
            times,
            width: source.width,
            height: source.height,
            mime: MIME_BY_FRAME_FORMAT[options.format],
            quality: options.quality,
          },
          // The last tenth is the ZIP, which reports nothing of its own.
          { signal, onProgress: (pct) => onProgress?.(Math.round(pct * 0.9)) },
        );
  // `finish()`-ing an empty archive would hand over a valid, empty ZIP and
  // call it a success.
  if (captured.length === 0) throw new Error(NO_FRAMES_MESSAGE);

  const written = writtenFormat(captured[0].blob, options.format);
  const frames: ExtractedFrame[] = captured.map((shot, i) => ({
    index: i + 1,
    timeSeconds: shot.timeSeconds,
    blob: shot.blob,
    fileName: frameFileName(i + 1, shot.timeSeconds, captured.length, written),
  }));

  const warnings: string[] = [];
  if (written !== options.format) {
    warnings.push(formatFallbackWarning(options.format, written));
  }
  const absorbed = times.length - captured.length;
  if (absorbed > 0) {
    warnings.push(
      `${absorbed} of the moments these settings asked for fell inside a picture that had already been saved — this video does not have a distinct frame that often. ${frames.length} frames were saved instead of ${plan.times.length}.`,
    );
  }
  const unreached = plan.times.length - times.length;
  if (unreached > 0) {
    warnings.push(
      `The video ran out of pictures before the end — a clip's stated length is usually its audio, which carries on a little past the final frame, so a moment planned inside that last fraction of a second has no picture to save. So the last ${unreached} of the ${plan.times.length} planned frames are missing from this ZIP.`,
    );
  }

  const blob = await zipFrames(frames);
  onProgress?.(100);

  return {
    blob,
    fileName: framesZipName(file.name),
    originalSize: file.size,
    newSize: blob.size,
    ...(warnings.length > 0 ? { warnings } : {}),
    frames,
    requestedFrames: plan.requestedFrames,
    capped: plan.capped,
    durationSeconds: source.durationSeconds,
  };
}

export async function captureVideoThumbnail(
  file: File,
  options: ThumbnailOptions,
  ctx: ProcessingContext = {},
): Promise<ThumbnailResult> {
  const { signal } = ctx;
  throwIfAborted(signal);
  const source = await probeVideo(file, { signal });
  const { width, height } = scaleThumbnail(source.width, source.height, options.width);
  const requested = Number.isFinite(options.timeSeconds) ? Math.max(0, options.timeSeconds) : 0;

  const [taken] = await captureVideoFrames(
    file,
    {
      // Past the last picture, take the last picture. Its real time is reported.
      times: [Math.min(requested, source.pictureEndSeconds)],
      width,
      height,
      mime: MIME_BY_FRAME_FORMAT[options.format],
      quality: options.quality,
    },
    // No progress: this is one frame, so a percentage would be invented.
    { signal },
  );
  if (!taken) throw new Error(NO_THUMBNAIL_MESSAGE);

  const written = writtenFormat(taken.blob, options.format);
  return {
    blob: taken.blob,
    fileName: thumbnailFileName(file.name, taken.timeSeconds, written),
    originalSize: file.size,
    newSize: taken.blob.size,
    ...(written !== options.format
      ? { warnings: [formatFallbackWarning(options.format, written)] }
      : {}),
    timeSeconds: taken.timeSeconds,
    width,
    height,
  };
}
