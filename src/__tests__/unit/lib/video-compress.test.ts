import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  What `compressVideo` DECIDES: the numbers it hands the video worker, and what
  it says about the result. Decoding, encoding and writing happen in
  `video-engine.ts`, which jsdom cannot run; `conversion/video-decode.spec.ts`,
  `video.spec.ts` and `surround-audio.spec.ts` check those on real files.
*/
const { probeVideo, transcodeVideo, assertWebCodecsSupported } = vi.hoisted(() => ({
  probeVideo: vi.fn(),
  transcodeVideo: vi.fn(),
  assertWebCodecsSupported: vi.fn(),
}));
vi.mock("@/lib/workers/video-client", () => ({ probeVideo, transcodeVideo }));
vi.mock("@/lib/tools/video-utils", () => ({ assertWebCodecsSupported }));

import { compressVideo } from "@/lib/tools/video-compress";
import { NO_SOUND_ENCODER_MESSAGE } from "@/lib/utils/webcodecs-support";
import type { VideoProbe } from "@/lib/workers/video-protocol";

const CLIP: VideoProbe = {
  durationSeconds: 60,
  pictureEndSeconds: 60,
  width: 1920,
  height: 1080,
  fps: 30,
  audio: "decodable",
};

/** A File that reports `bytes`, so the never-inflate cap has something to read. */
function sized(bytes: number, name = "input.mp4"): File {
  const file = new File(["video"], name, { type: "video/mp4" });
  Object.defineProperty(file, "size", { value: bytes });
  return file;
}
const big = (name?: string) => sized(500_000_000, name);
const settings = () => transcodeVideo.mock.calls[0][1];
const source = (over: Partial<VideoProbe>) => probeVideo.mockResolvedValue({ ...CLIP, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  probeVideo.mockResolvedValue(CLIP);
  transcodeVideo.mockResolvedValue({ blob: new Blob([new Uint8Array(50)], { type: "video/mp4" }), warnings: [] });
});

describe("compressVideo", () => {
  it.each([
    ["whatsapp", 1280, 720, 1_000_000, 96_000],
    ["email", 854, 480, 500_000, 64_000],
    ["web", 1920, 1080, 2_000_000, 128_000],
  ] as const)("%s: %i×%i at %i bps", async (preset, width, height, videoBitrate, audioBitrate) => {
    const result = await compressVideo(big(), preset);
    expect(settings()).toEqual({
      from: 0,
      to: 60,
      width,
      height,
      videoBitrate,
      audioBitrate,
      fps: 30,
      maxFps: 60,
    });
    expect(result).toMatchObject({ originalSize: 500_000_000, newSize: 50 });
    expect(result.blob.type).toBe("video/mp4");
    expect(result.warnings).toBeUndefined();
  });

  it("names the file after the source, whatever dots it holds", async () => {
    expect((await compressVideo(big("my.cool.video.mov"), "web")).fileName).toBe(
      "my.cool.video-compressed.mp4",
    );
  });

  it("never enlarges a small video", async () => {
    source({ width: 640, height: 360 });
    await compressVideo(big(), "whatsapp");
    expect(settings()).toMatchObject({ width: 640, height: 360 });
  });

  it("limits a portrait clip by its height, so it stays portrait", async () => {
    source({ width: 1080, height: 1920 });
    await compressVideo(big(), "whatsapp");
    expect(settings()).toMatchObject({ width: 406, height: 720 });
  });

  it("rounds odd sizes up to even ones, which H.264 needs", async () => {
    source({ width: 641, height: 479 });
    await compressVideo(big(), "email");
    expect(settings()).toMatchObject({ width: 642, height: 480 });
  });

  it("caps the target at 90% of the source's bitrate when the source is leaner", async () => {
    // 7.5 MB over 60 s = 1 Mbps, under the 2 Mbps preset.
    await compressVideo(sized(7_500_000), "web");
    expect(settings().videoBitrate).toBe(900_000);
  });

  it("never drops the target below the 200 kbps floor", async () => {
    await compressVideo(sized(100_000), "web");
    expect(settings().videoBitrate).toBe(200_000);
  });

  it("asks for no soundtrack when there is none", async () => {
    source({ audio: "none" });
    const result = await compressVideo(big(), "web");
    expect(settings().audioBitrate).toBeNull();
    expect(result.warnings).toBeUndefined();
  });

  it("says so when the soundtrack could not be read", async () => {
    source({ audio: "undecodable" });
    const result = await compressVideo(big(), "web");
    expect(settings().audioBitrate).toBeNull();
    expect(result.warnings?.join(" ")).toMatch(/no sound/i);
  });

  it("passes progress and cancel through, and finishes on 100", async () => {
    const onProgress = vi.fn();
    const { signal } = new AbortController();
    await compressVideo(big(), "web", { onProgress, signal });
    expect(probeVideo.mock.calls[0][1]).toEqual({ signal });
    expect(transcodeVideo.mock.calls[0][2]).toEqual({ onProgress, signal });
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });

  it("does nothing when already cancelled or when the browser can't encode", async () => {
    await expect(
      compressVideo(big(), "web", { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
    assertWebCodecsSupported.mockImplementation(() => {
      throw new Error("no WebCodecs");
    });
    await expect(compressVideo(big(), "web")).rejects.toThrow("no WebCodecs");
    expect(probeVideo).not.toHaveBeenCalled();
  });

  it("lets the worker's own message reach the user", async () => {
    transcodeVideo.mockRejectedValue(new Error(NO_SOUND_ENCODER_MESSAGE));
    await expect(compressVideo(big(), "web")).rejects.toThrow(NO_SOUND_ENCODER_MESSAGE);
  });
});

describe("compressVideo — a range at the source's own quality (the exact trim)", () => {
  const trim = (range: { start: number; end: number }, bytes = 60_000_000) =>
    compressVideo(sized(bytes), "web", {}, { range, matchSource: true });

  it("keeps the size, the bitrate and every frame", async () => {
    source({ width: 3840, height: 2160, fps: 120 });
    await trim({ start: 10, end: 20 });
    expect(settings()).toEqual({
      from: 10,
      to: 20,
      width: 3840,
      height: 2160,
      videoBitrate: 8_000_000,
      audioBitrate: 128_000,
      fps: 120,
      maxFps: null,
    });
  });

  it("clamps a range that runs past the end of the file", async () => {
    await trim({ start: 55, end: 90 });
    expect(settings()).toMatchObject({ from: 55, to: 60 });
  });

  it("gives a very lean source a usable bitrate", async () => {
    await trim({ start: 0, end: 1 }, 100_000);
    expect(settings().videoBitrate).toBe(500_000);
  });
});
