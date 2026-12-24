import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { UNDECODABLE_AUDIO_WARNING } from "@/lib/utils/webcodecs-support";
import { probeVideo, transcodeVideo } from "@/lib/workers/video-client";
import { assertWebCodecsSupported } from "./video-utils";

export type CompressionPreset = "whatsapp" | "email" | "web";

/**
 * The second arm of this engine: a size CEILING in KB instead of one of the
 * three named presets. `compressVideo` accepts either.
 */
export interface VideoSizeTarget {
  targetSizeKb: number;
}

export type VideoCompressionMode = CompressionPreset | VideoSizeTarget;

interface PresetConfig {
  maxHeight: number;
  bitrate: number;
  audioBitrate: number;
}

const PRESET_CONFIG: Record<CompressionPreset, PresetConfig> = {
  whatsapp: { maxHeight: 720, bitrate: 1_000_000, audioBitrate: 96_000 },
  email: { maxHeight: 480, bitrate: 500_000, audioBitrate: 64_000 },
  web: { maxHeight: 1080, bitrate: 2_000_000, audioBitrate: 128_000 },
};

/**
 * Everything the MP4 container spends that the two bitrates do not: the moov
 * atom, the per-sample tables, the chunk headers. It scales with the number of
 * SAMPLES rather than with the bitrate, so this 6% is an allowance, not a
 * measurement — which is precisely why the finished size is measured and
 * reported (`VideoSizeTargetOutcome.met`) rather than promised anywhere.
 */
const MUX_HEADROOM = 0.94;

/**
 * The bitrate below which H.264 stops being video and becomes a slideshow of
 * blocks. A target that would need less than this is clamped UP to it and
 * reported as `atFloor`, so the run comes back honestly over the ceiling
 * instead of silently mangled and under it.
 *
 * Exported because the UI names this floor when it explains a missed target.
 */
export const SIZE_TARGET_MIN_VIDEO_BITRATE = 120_000;

/**
 * AAC rungs, descending. The solver takes the highest one that fits inside
 * `AUDIO_BUDGET_SHARE` of the whole budget so a long clip squeezed into a
 * small ceiling does not spend its entire allowance on the soundtrack — a
 * 40-minute recording at 25 MB has ~87 kbps TOTAL, and a fixed 128 kbps track
 * would have left the video a negative budget.
 */
const AUDIO_LADDER = [128_000, 96_000, 64_000, 48_000, 32_000] as const;
const AUDIO_BUDGET_SHARE = 0.25;

/**
 * Resolution the solved bitrate can actually carry, largest first. A pure
 * bitrate solve with no height rule encodes 1080p at 90 kbps, which is a
 * target met and a video destroyed; stepping the height down spends the same
 * bits on fewer pixels. These thresholds are conventional H.264 streaming
 * rules of thumb, not measurements — the copy calls them a heuristic and the
 * chosen height is reported back so nothing here is a hidden decision.
 *
 * Only ever a CEILING: `compressVideo` scales down to `maxHeight` and never
 * up, so a 480p source handed a 1080p rung is left at 480p.
 */
const HEIGHT_LADDER: readonly { minBitrate: number; height: number }[] = [
  { minBitrate: 4_000_000, height: 2160 },
  { minBitrate: 1_500_000, height: 1080 },
  { minBitrate: 800_000, height: 720 },
  { minBitrate: 400_000, height: 480 },
  { minBitrate: 200_000, height: 360 },
  { minBitrate: 0, height: 240 },
];

/**
 * The share of the source's own bitrate the never-inflate cap allows a
 * re-encode to spend. Applied to the WHOLE plan — video plus audio — because
 * that sum is what the muxer writes; capping the video alone and then adding
 * a freshly-chosen AAC track beside it is how a 4 MB clip came back at 4.5 MB
 * under a page saying it could not.
 */
const NEVER_INFLATE_SHARE = 0.9;

/** What the solver decided, before a single frame is encoded. */
export interface SizeTargetPlan {
  videoBitrate: number;
  /** null when the source carries no audio track at all. */
  audioBitrate: number | null;
  maxHeight: number;
  /** The solve landed under `SIZE_TARGET_MIN_VIDEO_BITRATE` and was raised to it. */
  atFloor: boolean;
  /**
   * The solve asked for MORE than the source itself spends, so the
   * never-inflate cap bound the plan — video AND audio together.
   *
   * It is not a promise that the output is smaller. `SIZE_TARGET_MIN_VIDEO_BITRATE`
   * is a floor this tool will not encode below, and a near-static screencast
   * can spend less than that on everything it has; when the two collide the
   * floor wins and the file grows anyway. Which is why the UI decides its
   * sentence by WEIGHING the download rather than by reading this flag — see
   * `sourceCappedText`.
   */
  sourceCapped: boolean;
}

/** The plan, plus what the encode actually produced against it. */
export interface VideoSizeTargetOutcome extends SizeTargetPlan {
  targetBytes: number;
  /** MEASURED from the finished blob. Never predicted, never assumed. */
  met: boolean;
}

/** `ProcessedResult`, plus the size-target report when one was requested. */
export interface VideoCompressResult extends ProcessedResult {
  /** Present only for a `VideoSizeTarget` run; absent for the three presets. */
  sizeTarget?: VideoSizeTargetOutcome;
}

/**
 * Solve a video bitrate from a size ceiling and the clip's own length.
 *
 * Pure, and deliberately separate from the encode: this is the whole claim the
 * size-target tool makes, so it is unit-testable without WebCodecs. It TARGETS
 * a size — H.264 rate control is not a promise, and `met` is decided later by
 * weighing the file that came out.
 */
export function planSizeTarget(input: {
  targetBytes: number;
  durationSeconds: number;
  sourceBytes: number;
  hasAudio: boolean;
}): SizeTargetPlan {
  const { targetBytes, durationSeconds, sourceBytes, hasAudio } = input;
  /*
    A cleared or zeroed field must not quietly become "encode at the floor and
    call it a hit". There is no sane fallback for a target of 0, so say so.
  */
  if (!Number.isFinite(targetBytes) || targetBytes <= 0) {
    throw new Error("Set a target size above 0 MB before compressing.");
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(
      "Couldn't read how long this clip is, and a size target can only be solved from its length. Try an MP4 (H.264).",
    );
  }

  const ceilingBudget = ((targetBytes * 8) / durationSeconds) * MUX_HEADROOM;

  /*
    The same never-inflate cap the presets carry (see the block in
    `compressVideo`): aim a 25 MB ceiling at a 4 MB clip and the honest answer
    is a 4 MB clip, not a re-encode padded out to fill the ceiling.

    IT CAPS THE WHOLE PLAN, NOT THE VIDEO TRACK. It used to bound
    `videoBitrate` alone, after which the AAC rung — chosen from the TARGET's
    budget, so up to 128 kbps — was added on top and muxed beside it. The
    planned output was therefore `0.9·source + audio`, which is ABOVE the
    source for any clip spending less than about 1.28 Mbps in total: exactly
    the clips the cap exists for, since a clip already under the ceiling is
    the only kind that reaches it. A 4 MB/60 s clip with a soundtrack planned
    503,316 + 128,000 = 631,316 bps against a 559,241 bps source and came back
    at 4.5 MB.
  */
  const sourceRate =
    Number.isFinite(sourceBytes) && sourceBytes > 0
      ? (sourceBytes * 8) / durationSeconds
      : Number.POSITIVE_INFINITY;
  const neverInflateBudget = sourceRate * NEVER_INFLATE_SHARE;
  const sourceCapped = neverInflateBudget < ceilingBudget;
  const budget = sourceCapped ? neverInflateBudget : ceilingBudget;

  /*
    The audio rung comes out of the CAPPED budget for the same reason: a rung
    picked from the ceiling would be a rung the capped plan cannot afford, and
    the whole point of the cap is that the sum stays under the source.
  */
  const audioBitrate = hasAudio
    ? (AUDIO_LADDER.find((rung) => rung <= budget * AUDIO_BUDGET_SHARE) ??
      AUDIO_LADDER[AUDIO_LADDER.length - 1])
    : null;

  const solved = Math.round(budget - (audioBitrate ?? 0));
  const videoBitrate = Math.max(SIZE_TARGET_MIN_VIDEO_BITRATE, solved);

  return {
    videoBitrate,
    audioBitrate,
    maxHeight: heightForBitrate(videoBitrate),
    atFloor: solved < SIZE_TARGET_MIN_VIDEO_BITRATE,
    /*
      `atFloor` and `sourceCapped` are no longer mutually exclusive, and that
      is the fix rather than a regression. The old code clamped the cap itself
      UP to the floor (`Math.max(FLOOR, sourceRate * 0.9)`) so the two could
      never co-occur — which is precisely what made the cap toothless on the
      leanest clips. A clip spending less per second than this tool's floor is
      genuinely both: capped, and still raised to the floor.
    */
    sourceCapped,
  };
}

function heightForBitrate(bitrate: number): number {
  const rung =
    HEIGHT_LADDER.find((r) => bitrate >= r.minBitrate) ?? HEIGHT_LADDER[HEIGHT_LADDER.length - 1];
  return rung.height;
}

/**
 * Re-encode only part of the source, at the source's own size and bitrate —
 * what an EXACT trim needs (`video-trim.ts`). A stream copy can only start on
 * a keyframe; decoding from the cut point and encoding again is the only way
 * a clip can begin on the frame the user picked. `matchSource` keeps the
 * resolution, the frame rate and the bitrate, so the trim is not also a
 * quality downgrade the user never asked for.
 */
export interface EncodeRangeOptions {
  range?: { start: number; end: number };
  matchSource?: boolean;
}

/**
 * The most frames per second a compressed file keeps. A 240 fps slow-motion
 * clip at a sharing bitrate would have a quarter of the bits per picture and
 * look far worse for motion no screen it is shared to will show.
 */
const MAX_COMPRESSED_FPS = 60;

/** H.264 has no odd dimensions. Rounds up, so no edge is cropped. */
const even = (n: number) => n + (n % 2);

/**
 * Compress a video to H.264/AAC MP4.
 *
 * `mode` is either one of the three named presets or a `{ targetSizeKb }`
 * ceiling; the ceiling arm solves a bitrate through `planSizeTarget` and
 * reports what it actually achieved on `result.sizeTarget`.
 *
 * This decides the numbers. The decoding and encoding happen in the video
 * worker (`video-engine.ts`).
 */
export async function compressVideo(
  file: File,
  mode: VideoCompressionMode,
  ctx: ProcessingContext = {},
  { range, matchSource = false }: EncodeRangeOptions = {},
): Promise<VideoCompressResult> {
  const { onProgress, signal } = ctx;
  const sizeTarget = typeof mode === "string" ? null : mode;

  throwIfAborted(signal);
  assertWebCodecsSupported();
  const source = await probeVideo(file, { signal });
  const { durationSeconds: duration } = source;
  const hasAudio = source.audio === "decodable";

  /*
    The presets are fixed TARGET bitrates. Aimed at a clip that is already
    leaner than the target they inflate it — a 158 KB source came back at
    213 KB and was still presented as "compressed". Cap the target at 90% of
    what the source actually spends per second so the output cannot be a
    bigger file than the input, with a 200 kbps floor so a tiny clip is not
    re-encoded into mush.

    The size-target arm solves its own bitrate from the ceiling and the
    probed duration, carrying the same never-inflate cap — see
    `planSizeTarget`.
  */
  const plan = sizeTarget
    ? planSizeTarget({
        targetBytes: sizeTarget.targetSizeKb * 1024,
        durationSeconds: duration,
        sourceBytes: file.size,
        hasAudio,
      })
    : null;
  const sourceRate = (file.size * 8) / duration;

  let maxHeight: number;
  let videoBitrate: number;
  let audioBitrate: number | null;
  if (matchSource) {
    maxHeight = source.height;
    // The whole file's rate, video and audio together, is a slight
    // over-estimate of the picture's share — the safe direction for a trim,
    // which should not look worse than its source.
    videoBitrate = Math.max(500_000, Math.round(sourceRate));
    audioBitrate = 128_000;
  } else if (plan) {
    ({ maxHeight, videoBitrate, audioBitrate } = plan);
  } else {
    const preset = PRESET_CONFIG[mode as CompressionPreset];
    maxHeight = preset.maxHeight;
    videoBitrate = Math.min(preset.bitrate, Math.max(200_000, Math.round(sourceRate * 0.9)));
    audioBitrate = preset.audioBitrate;
  }

  const scale = Math.min(1, maxHeight / source.height);
  const from = Math.max(0, Math.min(range?.start ?? 0, duration));
  const to = Math.max(from, Math.min(range?.end ?? duration, duration));

  const { blob, warnings } = await transcodeVideo(
    file,
    {
      from,
      to,
      width: even(Math.round(source.width * scale)),
      height: even(Math.round(source.height * scale)),
      videoBitrate,
      audioBitrate: hasAudio ? audioBitrate : null,
      fps: source.fps,
      maxFps: matchSource ? null : MAX_COMPRESSED_FPS,
    },
    ctx,
  );
  if (source.audio === "undecodable") warnings.push(UNDECODABLE_AUDIO_WARNING);
  onProgress?.(100);

  return {
    blob,
    fileName: `${file.name.replace(/\.[^.]+$/, "")}-compressed.mp4`,
    originalSize: file.size,
    newSize: blob.size,
    ...(warnings.length ? { warnings } : {}),
    /*
      The whole honesty of the size-target tool sits on this one line: `met` is
      the finished file WEIGHED against the ceiling, not the solver's opinion
      of itself. A rate-control overshoot or a container that cost more than
      MUX_HEADROOM allowed shows up here as a miss, and the UI says so rather
      than presenting the overshoot as a success.
    */
    ...(plan && sizeTarget
      ? {
          sizeTarget: {
            ...plan,
            targetBytes: sizeTarget.targetSizeKb * 1024,
            met: blob.size <= sizeTarget.targetSizeKb * 1024,
          },
        }
      : {}),
  };
}
