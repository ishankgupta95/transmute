/**
 * Whether this browser can decode and re-encode video in the page: the
 * WebCodecs video and audio encoders, the video decoder and `VideoFrame`.
 *
 * A leaf with zero imports so worker entrypoints and the pre-flight UI can
 * share it. Every probe is typeof-guarded so calling it anywhere is safe. Not
 * memoised — the answer can't change mid-session, but tests stub these
 * globals per case.
 */
export function isWebCodecsEncodeSupported(): boolean {
  return (
    typeof VideoEncoder !== "undefined" &&
    typeof VideoDecoder !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof VideoFrame !== "undefined"
  );
}

/**
 * The one user-facing sentence for the missing-encoder case, shared by the
 * pre-flight banners and `assertWebCodecsSupported` so the page and the
 * post-click error can never disagree.
 */
export const WEBCODECS_UNSUPPORTED_MESSAGE =
  "This browser can't encode video in the page — it doesn't support the WebCodecs API. Please use Chrome or Edge.";

/** Neither AAC nor Opus can be written, so a clip with sound is refused. */
export const NO_SOUND_ENCODER_MESSAGE =
  "This browser can't write the sound in this video. Update it, or use the latest Chrome or Edge.";

/** The run worked, with the sound in a format fewer players know. */
export const OPUS_SOUND_WARNING =
  "The sound was saved as Opus, because this browser can't write AAC. Web browsers and VLC play it, but some older players may show the video without sound.";

/** Not a video, damaged, or a container the engine can't read. */
export const UNREADABLE_VIDEO_MESSAGE =
  "Couldn't read this video. The file may be damaged, or its format isn't supported here. MP4, MOV, WebM and MKV work.";

/** Opened, but this browser has no decoder for the picture. */
export const UNSUPPORTED_VIDEO_CODEC_MESSAGE =
  "This browser can't decode the picture in this video. Try an MP4 with H.264 video.";

/** The run worked, but the soundtrack could not be carried over. */
export const UNDECODABLE_AUDIO_WARNING =
  "The new video has no sound. This browser can't decode the soundtrack in your file, so only the picture was kept.";

/**
 * The MP4 an H.264 encoder cannot write here, in one sentence.
 *
 * A WebCodecs encoder is supposed to hand the codec description back on the
 * metadata of its FIRST chunk, and an MP4 cannot be written without it. An
 * encoder that omits it (WebKit's, measured) used to surface as a raw library
 * exception, which is what Safari users were shown as their error message.
 *
 * Exported so `CompressVideoUI` can print the SAME sentence from its
 * pre-flight probe — the page and the post-click error must never disagree,
 * which is the rule `WEBCODECS_UNSUPPORTED_MESSAGE` already keeps for the
 * missing-encoder case.
 */
export const WEBCODECS_MP4_METADATA_MESSAGE =
  "This browser can't write the compressed MP4 — its video encoder doesn't return the H.264 codec description the container needs. Please use Chrome or Edge.";
