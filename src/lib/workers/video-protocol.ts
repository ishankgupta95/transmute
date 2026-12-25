/**
 * Message shapes shared by video-client.ts (main thread) and video.worker.ts.
 * Types only.
 *
 * The split: everything that DECIDES (bitrates, output sizes, which moments to
 * save) stays on the main thread in `lib/tools/`, where it is pure and unit
 * tested. The worker is handed concrete numbers and does the reading, decoding,
 * drawing, encoding and writing. So a job is always `probe`, a plan, then one
 * of the others.
 */
import type { CaptionCue, CaptionStyle } from "@/lib/tools/caption-draw";

export interface VideoProbe {
  /** The longer of the picture and the sound, as a player would show it. */
  durationSeconds: number;
  /** Where the last picture stops showing. Often a little before the duration. */
  pictureEndSeconds: number;
  /** As displayed: a phone's rotation and non-square pixels already applied. */
  width: number;
  height: number;
  /** Average, 0 when the file has too few frames to tell. */
  fps: number;
  /** `undecodable`: there is a soundtrack, and this browser can't read it. */
  audio: "none" | "decodable" | "undecodable";
}

export interface CropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TranscodeSettings {
  /** Seconds of the source to keep. */
  from: number;
  to: number;
  /** Output size. Both must be even: H.264 has no odd dimensions. */
  width: number;
  height: number;
  videoBitrate: number;
  /** null writes no soundtrack. */
  audioBitrate: number | null;
  /** The source's frame rate, for the encoder's rate control. */
  fps: number;
  /** Drop frames beyond this rate. null keeps every one. */
  maxFps: number | null;
  /** The part of the upright picture to keep. Absent keeps all of it. */
  crop?: CropRegion;
  /** 2 plays twice as fast. Absent is 1. */
  speed?: number;
  /** Whether a new speed also moves the pitch, the way a tape does. */
  pitchFollows?: boolean;
  /** Drawn onto the picture. Times are the source's, before any change of speed. */
  captions?: { cues: CaptionCue[]; style: CaptionStyle };
}

export interface TranscodedClip {
  bytes: ArrayBuffer;
  /** How the soundtrack was written: `copied` is the source's own AAC. */
  sound: "aac" | "copied" | "opus" | null;
}

export interface GifSettings {
  from: number;
  to: number;
  fps: number;
  width: number;
  height: number;
}

export interface FramesSettings {
  /** Seconds, ascending. Each saves the picture showing at that moment. */
  times: number[];
  width: number;
  height: number;
  mime: string;
  quality?: number;
}

export type VideoJob =
  | { op: "probe"; file: File }
  | { op: "transcode"; file: File; settings: TranscodeSettings }
  | { op: "gif"; file: File; settings: GifSettings }
  | { op: "frames"; file: File; settings: FramesSettings };

/** One saved picture, with the time it really comes from. */
export interface CapturedFrame {
  timeSeconds: number;
  blob: Blob;
}
