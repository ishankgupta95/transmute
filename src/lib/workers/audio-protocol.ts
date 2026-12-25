/**
 * Message shapes shared by audio-client.ts (main thread) and
 * audio-encode.worker.ts. Types only.
 */

import type { SpeedChange } from "@/lib/tools/time-stretch";

export type AudioEncodeJob = {
  /** Change the length or the pitch before encoding. */
  shape?: SpeedChange;
} & (
  | {
      op: "mp3";
      /** One ArrayBuffer of Float32 samples per channel. Transferred. */
      channels: ArrayBuffer[];
      sampleRate: number;
      bitrate: number;
    }
  | {
      op: "wav";
      channels: ArrayBuffer[];
      sampleRate: number;
    }
);

export interface AudioEncodeResult {
  /** Encoded output. Transferred back. */
  bytes: ArrayBuffer;
  mime: string;
}
