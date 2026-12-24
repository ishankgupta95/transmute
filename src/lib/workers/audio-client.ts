import type { ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { WorkerPool } from "./pool";
import type { SpeedChange } from "@/lib/tools/time-stretch";
import type { AudioEncodeJob, AudioEncodeResult } from "./audio-protocol";

/**
 * Main-thread client for the audio encode pool.
 *
 * Split of labour (Web Audio leaves no choice): decode and resample happen on
 * the main thread — AudioContext/OfflineAudioContext don't exist in workers —
 * then the raw channel data crosses into a pool worker for the CPU-heavy
 * encode (LAME MP3, WAV interleave/quantise). Channel data is MOVED, not
 * copied: an hour of stereo is 1.3 GB, and nothing reads a buffer again after
 * encoding it.
 *
 * Audio tools are single-file, so the pool stays small: two workers cover an
 * encode overlapping a follow-up without hoarding memory.
 */

let pool: WorkerPool | null = null;

function getAudioPool(): WorkerPool {
  if (!pool) {
    pool = new WorkerPool({
      // Pre-bundled by scripts/build-workers.mjs — see image-client.ts.
      createWorker: () =>
        new Worker(
          `${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/workers/audio-encode.worker.js`,
          { type: "module" },
        ),
      maxWorkers: 2,
    });
  }
  return pool;
}

function supportsAudioWorker(): boolean {
  return typeof Worker !== "undefined";
}

/** Float32 PCM in flight + int16/MP3 output — roughly 1.5× the PCM bytes. */
function estimateEncodeBytes(channels: ArrayBuffer[]): number {
  return channels.reduce((sum, c) => sum + c.byteLength, 0) * 1.5;
}

/** Raw samples, for a caller that already holds just the part it wants. */
export interface PcmAudio {
  channels: Float32Array[];
  sampleRate: number;
}

function channelsOf(audio: AudioBuffer | PcmAudio): Float32Array[] {
  if ("channels" in audio) return audio.channels;
  return Array.from({ length: audio.numberOfChannels }, (_, ch) => audio.getChannelData(ch));
}

/** The samples as buffers the worker can take over. A view of part of a larger
 * buffer is copied, so the rest of it is not dragged along. */
function takeChannels(audio: AudioBuffer | PcmAudio): ArrayBuffer[] {
  return channelsOf(audio).map((c) =>
    c.byteLength === c.buffer.byteLength ? (c.buffer as ArrayBuffer) : (c.slice().buffer as ArrayBuffer),
  );
}

async function runEncode(
  buffer: AudioBuffer | PcmAudio,
  job: (channels: ArrayBuffer[]) => AudioEncodeJob,
  ctx: ProcessingContext,
): Promise<Blob> {
  throwIfAborted(ctx.signal);
  const channels = takeChannels(buffer);
  const result = await getAudioPool().run<AudioEncodeResult>(job(channels), {
    transfer: channels,
    memoryBytes: estimateEncodeBytes(channels),
    signal: ctx.signal,
    onProgress: ctx.onProgress,
  });
  return new Blob([result.bytes], { type: result.mime });
}

/** MP3-encode off the main thread (falls back inline). The samples are used up. */
export async function encodeMp3(
  buffer: AudioBuffer | PcmAudio,
  bitrate: number,
  ctx: ProcessingContext = {},
  shape?: SpeedChange,
): Promise<Blob> {
  if (!supportsAudioWorker() && !shape) {
    // Fallback imports the pure leaf module, never the wrappers — the
    // wrappers import this file, and a two-way edge here would recreate the
    // worker-bundle cycle audio-pcm.ts exists to prevent.
    const { encodePcmToMp3 } = await import("@/lib/tools/audio-pcm");
    // Awaited, not just returned: the encode is asynchronous now because
    // lamejs is fetched from /vendor/ rather than bundled, and a rejection
    // from that fetch should surface with this frame on the stack.
    return await encodePcmToMp3(channelsOf(buffer), buffer.sampleRate, bitrate);
  }
  return runEncode(buffer, (channels) => ({
    op: "mp3",
    shape,
    channels,
    sampleRate: buffer.sampleRate,
    bitrate,
  }), ctx);
}

/** WAV-encode off the main thread (falls back inline). The samples are used up. */
export async function encodeWav(
  buffer: AudioBuffer | PcmAudio,
  ctx: ProcessingContext = {},
  shape?: SpeedChange,
): Promise<Blob> {
  if (!supportsAudioWorker() && !shape) {
    const { encodePcmToWav } = await import("@/lib/tools/audio-pcm");
    return encodePcmToWav(channelsOf(buffer), buffer.sampleRate);
  }
  return runEncode(buffer, (channels) => ({
    op: "wav",
    shape,
    channels,
    sampleRate: buffer.sampleRate,
  }), ctx);
}
