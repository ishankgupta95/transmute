import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  What `videoToGif` decides. Frame picking, delays and pixels are checked on
  real files by `conversion/hardening.spec.ts` and `video-decode.spec.ts`.
*/
const { probeVideo, videoFramesToGif } = vi.hoisted(() => ({
  probeVideo: vi.fn(),
  videoFramesToGif: vi.fn(),
}));
vi.mock("@/lib/workers/video-client", () => ({ probeVideo, videoFramesToGif }));

import { videoToGif } from "@/lib/tools/video-to-gif";

const clip = (name = "party.mp4") => new File(["video"], name, { type: "video/mp4" });
const OPTIONS = { startTime: 1, endTime: 3, fps: 10, width: 480 };

beforeEach(() => {
  vi.resetAllMocks();
  probeVideo.mockResolvedValue({
    durationSeconds: 10.09,
    pictureEndSeconds: 10,
    width: 1920,
    height: 1080,
    fps: 30,
    audio: "none",
  });
  videoFramesToGif.mockResolvedValue(new Blob([new Uint8Array(70)], { type: "image/gif" }));
});

describe("videoToGif", () => {
  it("asks for the chosen range, rate and width, with the height to match", async () => {
    const result = await videoToGif(clip("my.party.mp4"), OPTIONS);
    expect(videoFramesToGif.mock.calls[0][1]).toEqual({
      from: 1,
      to: 3,
      fps: 10,
      width: 480,
      height: 270,
    });
    expect(result).toMatchObject({ fileName: "my.party.gif", originalSize: 5, newSize: 70 });
  });

  it("rounds the height to a whole pixel", async () => {
    await videoToGif(clip(), { ...OPTIONS, width: 333 });
    expect(videoFramesToGif.mock.calls[0][1].height).toBe(187);
  });

  it("ends where the pictures end, not where the sound does", async () => {
    await videoToGif(clip(), { ...OPTIONS, endTime: 10.09 });
    expect(videoFramesToGif.mock.calls[0][1].to).toBe(10);
  });

  it("refuses a selection with no pictures in it", async () => {
    await expect(videoToGif(clip(), { ...OPTIONS, startTime: 3 })).rejects.toThrow(
      "Select a clip longer than zero seconds.",
    );
    await expect(
      videoToGif(clip(), { ...OPTIONS, startTime: 10.02, endTime: 10.09 }),
    ).rejects.toThrow(/No frames were captured/);
    expect(videoFramesToGif).not.toHaveBeenCalled();
  });

  it("passes progress and cancel through, and finishes on 100", async () => {
    const onProgress = vi.fn();
    const { signal } = new AbortController();
    await videoToGif(clip(), OPTIONS, { onProgress, signal });
    expect(videoFramesToGif.mock.calls[0][2]).toEqual({ onProgress, signal });
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });
});
