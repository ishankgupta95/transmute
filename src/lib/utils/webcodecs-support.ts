/**
 * Whether this browser can ENCODE video in the page: VideoEncoder,
 * AudioEncoder, VideoFrame and requestVideoFrameCallback all present.
 *
 * Encode-specific on purpose — video-to-gif only decodes (it needs rVFC
 * alone), so it must not be gated on this predicate or Firefox would lose a
 * tool that works there today.
 *
 * A leaf with zero imports so worker entrypoints and the pre-flight UI can
 * share it. Every probe is typeof-guarded (including HTMLVideoElement, which
 * jsdom defines but SSR does not) so calling it anywhere is safe. Not
 * memoised — the answer can't change mid-session, but tests stub these
 * globals per case.
 */
export function isWebCodecsEncodeSupported(): boolean {
  return (
    typeof VideoEncoder !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof VideoFrame !== "undefined" &&
    typeof HTMLVideoElement !== "undefined" &&
    "requestVideoFrameCallback" in HTMLVideoElement.prototype
  );
}

/**
 * The one user-facing sentence for the missing-encoder case, shared by the
 * pre-flight banners and `assertWebCodecsSupported` so the page and the
 * post-click error can never disagree.
 */
export const WEBCODECS_UNSUPPORTED_MESSAGE =
  "This browser can't encode video in the page — it doesn't support the WebCodecs API. Please use Chrome or Edge.";

/**
 * The MP4 an H.264 encoder cannot write here, in one sentence.
 *
 * A WebCodecs encoder is supposed to hand the codec description back on the
 * metadata of its FIRST chunk. mp4-muxer keeps that as `track.info.decoderConfig`
 * and reaches straight into `.colorSpace`, so an encoder that omits it does not
 * produce a diagnosable failure — it produces the raw library exception
 * "null is not an object (evaluating 'track.info.decoderConfig.colorSpace')",
 * which is what Safari users were shown as their error message. WebKit encodes
 * the frames fine; it is the description it does not return.
 *
 * Exported so `CompressVideoUI` can print the SAME sentence from its
 * pre-flight probe — the page and the post-click error must never disagree,
 * which is the rule `WEBCODECS_UNSUPPORTED_MESSAGE` already keeps for the
 * missing-encoder case.
 */
export const WEBCODECS_MP4_METADATA_MESSAGE =
  "This browser can't write the compressed MP4 — its video encoder doesn't return the H.264 codec description the container needs. Please use Chrome or Edge.";
