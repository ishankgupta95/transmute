import { resolveDuration } from "./video-utils";
import { probeVideo } from "@/lib/workers/video-client";

export interface ClipInfo {
  seconds: number;
  dims: { w: number; h: number };
}

/**
 * A clip's length and size, from the page's player when it can show the clip
 * and otherwise from the engine that will do the work. The two do not open the
 * same files: a player may refuse a container the engine reads, or play the
 * sound of a clip whose picture it cannot decode.
 *
 * Pass null when the player refused the file. Rejects with a plain sentence.
 */
export async function readClip(file: File, player: HTMLVideoElement | null): Promise<ClipInfo> {
  if (player && player.videoWidth > 0 && player.videoHeight > 0) {
    const seconds = await resolveDuration(player);
    if (Number.isFinite(seconds) && seconds > 0) {
      return { seconds, dims: { w: player.videoWidth, h: player.videoHeight } };
    }
  }
  const probe = await probeVideo(file);
  return { seconds: probe.durationSeconds, dims: { w: probe.width, h: probe.height } };
}
