import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { UNDECODABLE_AUDIO_WARNING } from "@/lib/utils/webcodecs-support";
import { probeVideo, transcodeVideo } from "@/lib/workers/video-client";
import type { CropRegion, TranscodeSettings, VideoProbe } from "@/lib/workers/video-protocol";
import { plainCaption, type CaptionCue, type CaptionStyle } from "./caption-draw";
import { assertWebCodecsSupported } from "./video-utils";

/**
 * Crop, resize, change speed and burn in captions. Each decides its numbers
 * here and hands them to the one video engine, which writes an H.264 MP4.
 */

/** The smallest side H.264 hardware encoders accept without padding. */
export const MIN_VIDEO_SIDE = 32;
/** H.264 level 6.2, and what this browser's encoder is asked to prove. */
export const MAX_VIDEO_SIDE = 8192;
const AUDIO_BITRATE = 160_000;

/** H.264 has no odd sizes. Rounds to the nearest even one inside the limits. */
export function evenSide(n: number): number {
  const even = Math.round(n / 2) * 2;
  return Math.min(MAX_VIDEO_SIDE, Math.max(MIN_VIDEO_SIDE, even));
}

/** Keep a region inside the picture, on whole even pixels. */
export function fitCrop(region: CropRegion, width: number, height: number): CropRegion {
  const w = Math.min(evenSide(region.width), Math.floor(width / 2) * 2);
  const h = Math.min(evenSide(region.height), Math.floor(height / 2) * 2);
  return {
    x: Math.round(Math.min(Math.max(0, region.x), width - w)),
    y: Math.round(Math.min(Math.max(0, region.y), height - h)),
    width: w,
    height: h,
  };
}

/**
 * The rate that keeps this picture looking like its source.
 *
 * Fewer pixels need fewer bits, but not in proportion: half the pixels at half
 * the rate looks worse. The 0.75 power is the usual rule for H.264. Enlarging
 * adds no detail, so it is held to one and a half times the source's rate.
 */
export function pictureBitrate(
  sourceBytes: number,
  source: Pick<VideoProbe, "durationSeconds" | "width" | "height">,
  pixels: number,
): number {
  const sourceRate = (sourceBytes * 8) / source.durationSeconds;
  const share = (pixels / (source.width * source.height)) ** 0.75;
  // Older or leaner codecs than H.264 say more per bit, hence the 1.25.
  const rate = sourceRate * 1.25 * Math.min(1.5, share);
  return Math.round(Math.min(60_000_000, Math.max(500_000, rate)));
}

async function run(
  file: File,
  suffix: string,
  ctx: ProcessingContext,
  plan: (source: VideoProbe) => Partial<TranscodeSettings> & { width: number; height: number },
): Promise<ProcessedResult> {
  throwIfAborted(ctx.signal);
  assertWebCodecsSupported();
  const source = await probeVideo(file, { signal: ctx.signal });
  const settings = plan(source);
  const speed = settings.speed ?? 1;
  const { blob, warnings } = await transcodeVideo(
    file,
    {
      from: 0,
      to: source.durationSeconds,
      // Twice the speed is twice the pictures a second, up to a point.
      videoBitrate: Math.round(
        pictureBitrate(file.size, source, settings.width * settings.height) *
          Math.min(2, Math.max(0.6, speed)),
      ),
      audioBitrate: source.audio === "decodable" ? AUDIO_BITRATE : null,
      fps: source.fps,
      maxFps: null,
      ...settings,
    },
    ctx,
  );
  if (source.audio === "undecodable") warnings.push(UNDECODABLE_AUDIO_WARNING);
  ctx.onProgress?.(100);
  return {
    blob,
    fileName: `${file.name.replace(/\.[^.]+$/, "")}-${suffix}.mp4`,
    originalSize: file.size,
    newSize: blob.size,
    ...(warnings.length ? { warnings } : {}),
  };
}

export function cropVideo(
  file: File,
  { region }: { region: CropRegion },
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  return run(file, "cropped", ctx, (source) => {
    const crop = fitCrop(region, source.width, source.height);
    return { crop, width: crop.width, height: crop.height };
  });
}

export function resizeVideo(
  file: File,
  size: { width: number; height: number },
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  return run(file, `${size.width}x${size.height}`, ctx, () => ({
    width: evenSide(size.width),
    height: evenSide(size.height),
  }));
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
/** Past this a screen shows no difference and the file only grows. */
const MAX_OUTPUT_FPS = 60;

export interface VideoSpeedOptions {
  speed: number;
  sound: "pitch" | "tape" | "none";
}

export function changeVideoSpeed(
  file: File,
  { speed, sound }: VideoSpeedOptions,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  if (!(speed >= MIN_SPEED && speed <= MAX_SPEED)) {
    return Promise.reject(new Error(`Choose a speed from ${MIN_SPEED}× to ${MAX_SPEED}×.`));
  }
  return run(file, `${speed}x`, ctx, (source) => ({
    width: evenSide(source.width),
    height: evenSide(source.height),
    speed,
    pitchFollows: sound === "tape",
    maxFps: source.fps * speed > MAX_OUTPUT_FPS ? Math.max(MAX_OUTPUT_FPS, source.fps) : null,
    ...(sound === "none" ? { audioBitrate: null } : {}),
  }));
}

export interface BurnCaptionsOptions {
  cues: CaptionCue[];
  style: CaptionStyle;
}

export function burnCaptions(
  file: File,
  { cues, style }: BurnCaptionsOptions,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  return run(file, "subtitled", ctx, (source) => ({
    width: evenSide(source.width),
    height: evenSide(source.height),
    captions: { cues, style },
  }));
}

export interface LoadedCaptions {
  cues: CaptionCue[];
  /** Captions that ended before they began, or said nothing. */
  skipped: number;
}

/** A subtitle file as cues this engine can draw. */
export async function readCaptions(file: File): Promise<LoadedCaptions> {
  const { decodeSubtitleBytes, detectSubtitleFormat, parseSubtitles } = await import("./subtitles");
  const { text } = decodeSubtitleBytes(new Uint8Array(await file.arrayBuffer()));
  const format = detectSubtitleFormat(text);
  if (!format) throw new Error("This is not a subtitle file. SRT, VTT and ASS files work.");
  const { cues: parsed } = parseSubtitles(text, format);
  const cues = parsed
    .map((c) => ({ start: c.start / 1000, end: c.end / 1000, text: plainCaption(c.text) }))
    .filter((c) => c.end > c.start && c.text);
  if (cues.length === 0) throw new Error("There are no subtitles with words and times in this file.");
  return { cues, skipped: parsed.length - cues.length };
}
