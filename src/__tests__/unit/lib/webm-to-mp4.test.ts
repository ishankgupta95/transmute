import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  What `webmToMp4` decides. The conversion itself runs in the video worker and
  is checked on real files by `conversion/video.spec.ts` and
  `conversion/video-decode.spec.ts`.
*/
const { probeVideo, transcodeVideo, assertWebCodecsSupported } = vi.hoisted(() => ({
  probeVideo: vi.fn(),
  transcodeVideo: vi.fn(),
  assertWebCodecsSupported: vi.fn(),
}));
vi.mock("@/lib/workers/video-client", () => ({ probeVideo, transcodeVideo }));
vi.mock("@/lib/tools/video-utils", () => ({ assertWebCodecsSupported }));

import { webmToMp4 } from "@/lib/tools/webm-to-mp4";
import type { VideoProbe } from "@/lib/workers/video-protocol";

const CLIP: VideoProbe = {
  durationSeconds: 12.5,
  pictureEndSeconds: 12.4,
  width: 1280,
  height: 720,
  fps: 30,
  audio: "decodable",
};
const webm = (name = "recording.webm") => new File(["webm"], name, { type: "video/webm" });
const settings = () => transcodeVideo.mock.calls[0][1];

beforeEach(() => {
  vi.resetAllMocks();
  probeVideo.mockResolvedValue(CLIP);
  transcodeVideo.mockResolvedValue({ blob: new Blob([new Uint8Array(50)], { type: "video/mp4" }), warnings: [] });
});

describe("webmToMp4", () => {
  it("converts the whole clip at its own size, keeping every frame", async () => {
    const result = await webmToMp4(webm());
    expect(settings()).toEqual({
      from: 0,
      to: 12.5,
      width: 1280,
      height: 720,
      videoBitrate: 5_000_000,
      audioBitrate: 128_000,
      fps: 30,
      maxFps: null,
    });
    expect(result).toMatchObject({ fileName: "recording.mp4", originalSize: 4, newSize: 50 });
    expect(result.warnings).toBeUndefined();
  });

  it.each([
    [3840, 2160, 1920, 1080],
    [2160, 3840, 1080, 1920],
    [641, 479, 642, 480],
  ])("turns %i×%i into %i×%i", async (w, h, width, height) => {
    probeVideo.mockResolvedValue({ ...CLIP, width: w, height: h });
    await webmToMp4(webm());
    expect(settings()).toMatchObject({ width, height });
  });

  it("strips only the last extension", async () => {
    expect((await webmToMp4(webm("my.screen.webm"))).fileName).toBe("my.screen.mp4");
  });

  it("is silent about a clip with no sound, and says so when it had to drop some", async () => {
    probeVideo.mockResolvedValue({ ...CLIP, audio: "none" });
    expect((await webmToMp4(webm())).warnings).toBeUndefined();
    probeVideo.mockResolvedValue({ ...CLIP, audio: "undecodable" });
    expect((await webmToMp4(webm())).warnings?.join(" ")).toMatch(/no sound/i);
    for (const call of transcodeVideo.mock.calls) expect(call[1].audioBitrate).toBeNull();
  });

  it("passes progress and cancel through, and finishes on 100", async () => {
    const onProgress = vi.fn();
    const { signal } = new AbortController();
    await webmToMp4(webm(), { onProgress, signal });
    expect(transcodeVideo.mock.calls[0][2]).toEqual({ onProgress, signal });
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });

  it("stops before reading the file when the browser can't encode", async () => {
    assertWebCodecsSupported.mockImplementation(() => {
      throw new Error("no WebCodecs");
    });
    await expect(webmToMp4(webm())).rejects.toThrow("no WebCodecs");
    expect(probeVideo).not.toHaveBeenCalled();
  });
});
