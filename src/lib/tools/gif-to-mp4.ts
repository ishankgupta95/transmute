import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { isAbortError, throwIfAborted } from "@/lib/utils/abort";
import { WEBCODECS_MP4_METADATA_MESSAGE } from "@/lib/utils/webcodecs-support";
import { closeFrames, decodeAnimation, type DecodedGif } from "./gif-decode";
import { assertWebCodecsSupported, pickH264Config } from "./video-utils";

/**
 * Animated GIF → H.264 MP4, with WebCodecs and mp4-muxer. No FFmpeg: that would
 * cost the visitor a 31 MB download to do what the browser already can.
 *
 * TIMING. A GIF gives every frame its own delay, so the video is written with a
 * variable frame rate: each frame's timestamp is the sum of the delays before
 * it. Nothing is resampled to a fixed rate, which is what would drop or repeat
 * frames.
 *
 * The LAST frame needs help. mp4-muxer writes the gap BETWEEN samples and then
 * reuses the previous gap for the final one, whatever `duration` it was given
 * (`addSampleToTrack` in 5.x; measured 2026-12-23: a GIF ending 120 ms, 600 ms
 * came out 480 ms short). Many GIFs pause on their final frame, so it is
 * written as two identical halves: the reused gap is then the right one and the
 * total is exact. See `videoSamples`.
 *
 * LOOPING. MP4 has no "loop forever" flag that players honour. A loop count
 * repeats the already-encoded chunks with shifted timestamps: every pass opens
 * on the same keyframe, so ten loops cost one encode and cannot differ from
 * each other.
 */

export const MIN_LOOPS = 1;
export const MAX_LOOPS = 10;

export interface GifToMp4Options {
  /** How many times the animation plays in the file, 1–10. */
  loops: number;
  /** Shown through transparent areas, `#rrggbb`. H.264 has no transparency. */
  background: string;
}

export interface GifToMp4Result extends ProcessedResult {
  width: number;
  height: number;
  /** Frames in ONE pass of the animation. */
  frameCount: number;
  /** Length of the whole file, loops included. */
  durationMs: number;
}

export const SINGLE_FRAME_MESSAGE =
  "This GIF has only one frame, so there is no animation to turn into a video. To save it as a picture, use Image Compressor for a JPG or WebP, or Image Resizer for a PNG.";

export const UNREADABLE_GIF_MESSAGE =
  "This file could not be read as a GIF. It may be damaged, or a different format with a .gif name.";

/** H.264 level 5.2, the highest `pickH264Config` asks for: 36,864 macroblocks. */
const MAX_MACROBLOCKS = 36_864;

/** Below this an encoder has no whole macroblock to work with. */
const MIN_SIDE = 16;

/**
 * Bits per pixel per frame. GIF art is flat colour with hard edges, where H.264
 * artefacts show more than in camera footage, so this sits above the ~0.1
 * usually quoted for video.
 */
const BITS_PER_PIXEL = 0.15;
/** A one-frame-a-second slideshow still needs enough bits for each picture. */
const MIN_RATE_FPS = 8;
const MIN_BITRATE = 250_000;
/** Same share of the source `compress-video` allows itself. */
const NEVER_INFLATE_SHARE = 0.9;

export function evenSize(n: number): number {
  return n + (n % 2);
}

/** Start time of each frame in ms, plus the total. */
export function frameTimeline(delaysMs: readonly number[]): { startsMs: number[]; totalMs: number } {
  const startsMs: number[] = [];
  let totalMs = 0;
  for (const delay of delaysMs) {
    startsMs.push(totalMs);
    totalMs += delay;
  }
  return { startsMs, totalMs };
}

export interface VideoSample {
  /** Which GIF frame this sample shows. */
  frame: number;
  startUs: number;
  durationUs: number;
}

/** The samples of one pass: one per frame, except the last frame, which is two. */
export function videoSamples(delaysMs: readonly number[]): VideoSample[] {
  const { startsMs } = frameTimeline(delaysMs);
  const samples = delaysMs.map((delay, frame) => ({
    frame,
    startUs: startsMs[frame] * 1000,
    durationUs: delay * 1000,
  }));
  const last = samples.pop();
  if (!last) return [];
  const half = last.durationUs / 2;
  return [
    ...samples,
    { ...last, durationUs: half },
    { ...last, startUs: last.startUs + half, durationUs: half },
  ];
}

/**
 * Bitrate for one pass. Capped just under what the GIF itself spends so an
 * efficient GIF is not padded out, but never below a floor that keeps the
 * picture usable — so a very small GIF CAN come back larger, and the page says
 * so when it happens.
 */
export function pickBitrate(input: {
  width: number;
  height: number;
  frameCount: number;
  totalMs: number;
  sourceBytes: number;
}): number {
  const { width, height, frameCount, totalMs, sourceBytes } = input;
  const seconds = totalMs / 1000;
  const fps = Math.max(MIN_RATE_FPS, frameCount / seconds);
  const wanted = width * height * fps * BITS_PER_PIXEL;
  const ceiling = ((sourceBytes * 8) / seconds) * NEVER_INFLATE_SHARE;
  return Math.round(Math.max(MIN_BITRATE, Math.min(wanted, ceiling)));
}

/**
 * One frame onto the video canvas: background first, then the picture at its
 * own size. H.264 needs even dimensions, so an odd side gets ONE extra row or
 * column that repeats the picture's edge. Stretching to fit would soften every
 * pixel, and a background-coloured line would show as a seam.
 */
function drawFrame(
  ctx: CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  gif: { width: number; height: number },
  background: string,
): void {
  const { width: w, height: h } = gif;
  const { width: outW, height: outH } = ctx.canvas;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, outW, outH);
  if (outW > w) ctx.drawImage(bitmap, w - 1, 0, 1, h, w, 0, 1, h);
  if (outH > h) ctx.drawImage(bitmap, 0, h - 1, w, 1, 0, h, w, 1);
  if (outW > w && outH > h) ctx.drawImage(bitmap, w - 1, h - 1, 1, 1, w, h, 1, 1);
  ctx.drawImage(bitmap, 0, 0);
}

interface StoredChunk {
  data: Uint8Array;
  type: EncodedVideoChunkType;
  timestampUs: number;
}

interface EncodedPass {
  chunks: StoredChunk[];
  meta: EncodedVideoChunkMetadata;
}

async function encodePass(
  gif: DecodedGif,
  samples: readonly VideoSample[],
  config: VideoEncoderConfig,
  background: string,
  { onProgress, signal }: ProcessingContext,
): Promise<EncodedPass> {
  const canvas = document.createElement("canvas");
  canvas.width = config.width;
  canvas.height = config.height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Your browser could not open a canvas for this GIF.");

  const chunks: StoredChunk[] = [];
  let meta: EncodedVideoChunkMetadata | null = null;
  let failure: Error | null = null;
  // Wakes a parked backpressure wait. After an error or a cancel the encoder
  // never fires `dequeue` again, and the loop would wait forever.
  let wake: (() => void) | null = null;

  const encoder = new VideoEncoder({
    output: (chunk, chunkMeta) => {
      if (!meta && chunkMeta?.decoderConfig) meta = chunkMeta;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, type: chunk.type, timestampUs: chunk.timestamp });
    },
    // Recorded, not thrown: a throw here fires outside every try block.
    error: (e) => {
      failure ??= e instanceof Error ? e : new Error(String(e));
      wake?.();
    },
  });
  const check = () => {
    throwIfAborted(signal);
    if (failure) throw failure;
  };
  const onAbort = () => wake?.();
  signal?.addEventListener("abort", onAbort);

  try {
    encoder.configure(config);
    for (let i = 0; i < samples.length; i++) {
      check();
      drawFrame(ctx, gif.frames[samples[i].frame].bitmap, gif, background);
      const frame = new VideoFrame(canvas, {
        timestamp: samples[i].startUs,
        duration: samples[i].durationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: i % 60 === 0 });
      } finally {
        frame.close();
      }
      if (encoder.encodeQueueSize > 5) {
        await new Promise<void>((resolve) => {
          wake = () => {
            encoder.ondequeue = null;
            wake = null;
            resolve();
          };
          encoder.ondequeue = wake;
        });
      } else if (i % 8 === 7) {
        // Give the page a turn, so Cancel can be clicked on a long GIF.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      onProgress?.(10 + Math.round(((i + 1) / samples.length) * 85));
    }
    check();
    await encoder.flush();
    check();
  } catch (e) {
    // `encode()` on an encoder that has already failed throws its own
    // "closed codec" error. The recorded one is the cause.
    throw isAbortError(e) ? e : (failure ?? e);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (encoder.state !== "closed") encoder.close();
    canvas.width = 0;
    canvas.height = 0;
  }

  if (!meta) throw new Error(WEBCODECS_MP4_METADATA_MESSAGE);
  // A dropped frame would leave a video that quietly skips part of the GIF.
  if (chunks.length !== samples.length) {
    throw new Error("The video encoder skipped some frames of this GIF, so no file was made. Please try again.");
  }
  return { chunks, meta };
}

function muxLoops(
  pass: EncodedPass,
  size: { width: number; height: number },
  totalMs: number,
  loops: number,
): Blob {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: size.width, height: size.height },
    fastStart: "in-memory",
  });
  const totalUs = totalMs * 1000;
  for (let loop = 0; loop < loops; loop++) {
    pass.chunks.forEach((chunk, i) => {
      const endUs = pass.chunks[i + 1]?.timestampUs ?? totalUs;
      muxer.addVideoChunkRaw(
        chunk.data,
        chunk.type,
        loop * totalUs + chunk.timestampUs,
        endUs - chunk.timestampUs,
        loop === 0 && i === 0 ? pass.meta : undefined,
      );
    });
  }
  muxer.finalize();
  return new Blob([target.buffer], { type: "video/mp4" });
}

async function readGif(file: File, signal?: AbortSignal): Promise<DecodedGif> {
  try {
    // The type is forced: a dropped file can arrive with none, or a wrong one.
    return await decodeAnimation(new Blob([file], { type: "image/gif" }), signal);
  } catch (e) {
    if (isAbortError(e)) throw e;
    throw new Error(UNREADABLE_GIF_MESSAGE, { cause: e });
  }
}

export async function gifToMp4(
  file: File,
  { loops, background }: GifToMp4Options,
  ctx: ProcessingContext = {},
): Promise<GifToMp4Result> {
  const { onProgress, signal } = ctx;
  if (!Number.isInteger(loops) || loops < MIN_LOOPS || loops > MAX_LOOPS) {
    throw new Error(`Choose a loop count from ${MIN_LOOPS} to ${MAX_LOOPS}.`);
  }
  throwIfAborted(signal);
  assertWebCodecsSupported();

  const gif = await readGif(file, signal);
  try {
    throwIfAborted(signal);
    if (!gif.animated) throw new Error(SINGLE_FRAME_MESSAGE);
    onProgress?.(10);

    const width = evenSize(gif.width);
    const height = evenSize(gif.height);
    if (width < MIN_SIDE || height < MIN_SIDE) {
      throw new Error(
        `This GIF is ${gif.width}×${gif.height}. A video needs at least ${MIN_SIDE} pixels on each side.`,
      );
    }
    if (Math.ceil(width / 16) * Math.ceil(height / 16) > MAX_MACROBLOCKS) {
      throw new Error(
        `This GIF is ${gif.width}×${gif.height}, which is larger than an H.264 video can be here. Make it smaller with Resize GIF first.`,
      );
    }

    const delays = gif.frames.map((f) => f.delayMs);
    const { totalMs } = frameTimeline(delays);
    const config = await pickH264Config({
      width,
      height,
      bitrate: pickBitrate({
        width,
        height,
        frameCount: gif.frames.length,
        totalMs,
        sourceBytes: file.size,
      }),
      framerate: Math.max(1, Math.round((gif.frames.length * 1000) / totalMs)),
    });
    throwIfAborted(signal);

    const pass = await encodePass(gif, videoSamples(delays), config, background, ctx);
    const blob = muxLoops(pass, { width, height }, totalMs, loops);
    onProgress?.(100);
    return {
      blob,
      fileName: `${file.name.replace(/\.gif$/i, "")}.mp4`,
      originalSize: file.size,
      newSize: blob.size,
      width,
      height,
      frameCount: gif.frames.length,
      durationMs: totalMs * loops,
    };
  } finally {
    closeFrames(gif.frames);
  }
}
