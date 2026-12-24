import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { baseNameOf, encodeBuffer, planEncode, shapeWarnings } from "./audio-effects";
import { fadeGain } from "./audio-fade";
import { AUDIO_FORMAT_SPECS, DEFAULT_MP3_BITRATE, type AudioOutputFormat } from "./audio-format";
import type { SpeedChange } from "./time-stretch";

/** Change a recording's speed or pitch, or fade its ends. */

export interface AudioOutput {
  format: AudioOutputFormat;
  bitrate?: number;
}

export const MIN_AUDIO_SPEED = 0.25;
export const MAX_AUDIO_SPEED = 4;

export interface AudioSpeedOptions extends AudioOutput {
  speed: number;
  /** Half steps on a piano. Ignored when the pitch follows the speed. */
  semitones: number;
  pitchFollows: boolean;
}

export function speedChange({ speed, semitones, pitchFollows }: Omit<AudioSpeedOptions, keyof AudioOutput>): SpeedChange {
  return { speed, pitch: pitchFollows ? speed : 2 ** (semitones / 12) };
}

export function changeAudioSpeed(
  file: File,
  options: AudioSpeedOptions,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  const change = speedChange(options);
  if (!(options.speed >= MIN_AUDIO_SPEED && options.speed <= MAX_AUDIO_SPEED)) {
    return Promise.reject(new Error(`Choose a speed from ${MIN_AUDIO_SPEED}× to ${MAX_AUDIO_SPEED}×.`));
  }
  return shaped(file, options, ctx, "new-speed", () => {}, change);
}

export interface FadeOptions extends AudioOutput {
  /** Seconds. */
  fadeIn: number;
  fadeOut: number;
}

export function fadeAudio(
  file: File,
  options: FadeOptions,
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  const { fadeIn, fadeOut } = options;
  return shaped(file, options, ctx, "faded", (channels, rate) => {
    const total = channels[0].length;
    const length = total / rate;
    // Only the ends move, so only the ends are visited.
    const inEnd = Math.min(total, Math.ceil(fadeIn * rate));
    const outStart = Math.max(0, Math.floor(total - fadeOut * rate));
    for (const plane of channels) {
      for (let i = 0; i < inEnd; i++) plane[i] *= fadeGain(i / rate, length, fadeIn, fadeOut);
      for (let i = Math.max(inEnd, outStart); i < total; i++) {
        plane[i] *= fadeGain(i / rate, length, fadeIn, fadeOut);
      }
    }
  });
}

async function shaped(
  file: File,
  { format, bitrate = DEFAULT_MP3_BITRATE }: AudioOutput,
  ctx: ProcessingContext,
  suffix: string,
  edit: (channels: Float32Array[], sampleRate: number) => void,
  change?: SpeedChange,
): Promise<ProcessedResult> {
  const { decodeAudioFile } = await import("./audio-decode");
  const decoded = await decodeAudioFile(file, ctx);
  throwIfAborted(ctx.signal);
  const { sampleRate, numberOfChannels } = decoded;
  const channels = Array.from({ length: numberOfChannels }, (_, ch) => decoded.getChannelData(ch));
  edit(channels, sampleRate);

  const plan = planEncode(channels, sampleRate, format);
  const name = `${baseNameOf(file)}-${suffix}`;
  const blob = await encodeBuffer(
    { channels: plan.channels, sampleRate },
    format,
    bitrate,
    name,
    ctx,
    change,
  );
  const warnings = shapeWarnings(plan, sampleRate, numberOfChannels);
  return {
    blob,
    fileName: `${name}.${AUDIO_FORMAT_SPECS[format].ext}`,
    originalSize: file.size,
    newSize: blob.size,
    ...(warnings.length ? { warnings } : {}),
  };
}
