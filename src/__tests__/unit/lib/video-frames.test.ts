import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  The planning, naming, counting and zipping around frame export. The worker
  that decodes the pictures is a fake here: it hands back a picture for each
  moment, from a clip of a known frame rate. Real decoding, real pixels and
  real timestamps are checked by `conversion/frame-export.spec.ts`,
  `frame-walk-end.spec.ts` and `frames.spec.ts`.
*/
const { probeVideo, captureVideoFrames } = vi.hoisted(() => ({
  probeVideo: vi.fn(),
  captureVideoFrames: vi.fn(),
}));
vi.mock("@/lib/workers/video-client", () => ({ probeVideo, captureVideoFrames }));

import {
  captureVideoThumbnail,
  DEFAULT_MAX_FRAMES,
  extractVideoFrames,
  frameCapNotice,
  frameFileName,
  framesZipName,
  formatFrameTimestamp,
  planFrameTimes,
  scaleThumbnail,
  thumbnailFileName,
  zipFrames,
  type ExtractFramesOptions,
  type ExtractFramesResult,
} from "@/lib/tools/video-frames";

/** Types this browser's canvas can write. The rest fall back to PNG, per spec. */
let encodableTypes: Set<string>;

/** The worker's contract: the picture showing at each moment, each one once. */
function framesAt(fps: number) {
  captureVideoFrames.mockImplementation(async (_file, { times, mime }) => {
    const shown = new Set((times as number[]).map((t) => Math.floor(t * fps + 1e-6) / fps));
    const type = encodableTypes.has(mime) ? mime : "image/png";
    return [...shown].map((timeSeconds) => ({
      timeSeconds,
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type }),
    }));
  });
}

function clip(durationSeconds: number, over: object = {}) {
  probeVideo.mockResolvedValue({
    durationSeconds,
    pictureEndSeconds: durationSeconds,
    width: 1280,
    height: 720,
    fps: 30,
    audio: "none",
    ...over,
  });
}

const file = () => new File(["video-bytes"], "holiday.mp4", { type: "video/mp4" });

const EXTRACT_DEFAULTS: ExtractFramesOptions = {
  mode: "every-n-seconds",
  intervalSeconds: 1,
  format: "png",
  maxFrames: DEFAULT_MAX_FRAMES,
};

async function zipEntryNames(blob: Blob): Promise<string[]> {
  const JSZip = (await import("jszip")).default;
  const read = await JSZip.loadAsync(blob);
  return Object.keys(read.files).sort();
}

beforeEach(() => {
  vi.resetAllMocks();
  encodableTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
  clip(10);
  framesAt(30);
});

/* ── Planning ──────────────────────────────────────────────────────────── */

describe("planFrameTimes", () => {
  it("walks 0, i, 2i … and stops before the end of the clip", () => {
    const plan = planFrameTimes(10, { ...EXTRACT_DEFAULTS, intervalSeconds: 1 });
    // Ten frames, 0 s through 9 s. There is no frame AT 10 s.
    expect(plan.times).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(plan.requestedFrames).toBe(10);
    expect(plan.capped).toBe(false);
  });

  it("counts a partial trailing interval as a frame", () => {
    const plan = planFrameTimes(10.4, { ...EXTRACT_DEFAULTS, intervalSeconds: 3 });
    expect(plan.times).toEqual([0, 3, 6, 9]);
  });

  it("samples the middle of each slice in count mode, so the first frame is not the leader", () => {
    const plan = planFrameTimes(10, {
      ...EXTRACT_DEFAULTS,
      mode: "count",
      frameCount: 4,
    });
    expect(plan.times).toEqual([1.25, 3.75, 6.25, 8.75]);
    expect(plan.requestedFrames).toBe(4);
  });

  it("rejects an interval of zero rather than planning an infinite run", () => {
    expect(() => planFrameTimes(10, { ...EXTRACT_DEFAULTS, intervalSeconds: 0 })).toThrow(
      /longer than zero/i,
    );
  });

  it("rejects a frame count below one", () => {
    expect(() =>
      planFrameTimes(10, { ...EXTRACT_DEFAULTS, mode: "count", frameCount: 0 }),
    ).toThrow(/at least one frame/i);
  });

  it("refuses to plan against a duration it could not read", () => {
    expect(() => planFrameTimes(Infinity, EXTRACT_DEFAULTS)).toThrow(/how long this clip is/i);
    expect(() => planFrameTimes(0, EXTRACT_DEFAULTS)).toThrow(/how long this clip is/i);
  });
});

describe("planFrameTimes — the maxFrames ceiling", () => {
  /*
    The headline guarantee of /video-to-images. A run that asks for more than
    the ceiling must come back SHORT AND SAYING SO, never short and quiet.
  */
  it("stops the plan at the ceiling and records what was really asked for", () => {
    const plan = planFrameTimes(3600, {
      ...EXTRACT_DEFAULTS,
      intervalSeconds: 1,
      maxFrames: 300,
    });
    expect(plan.requestedFrames).toBe(3600);
    expect(plan.times).toHaveLength(300);
    expect(plan.capped).toBe(true);
    expect(plan.times[plan.times.length - 1]).toBe(299);
  });

  it("does not claim a cap when the request lands exactly on the ceiling", () => {
    const plan = planFrameTimes(300, {
      ...EXTRACT_DEFAULTS,
      intervalSeconds: 1,
      maxFrames: 300,
    });
    expect(plan.times).toHaveLength(300);
    expect(plan.capped).toBe(false);
  });

  it("caps count mode too", () => {
    const plan = planFrameTimes(600, {
      ...EXTRACT_DEFAULTS,
      mode: "count",
      frameCount: 1000,
      maxFrames: 300,
    });
    expect(plan.requestedFrames).toBe(1000);
    expect(plan.times).toHaveLength(300);
    expect(plan.capped).toBe(true);
  });
});

describe("scaleThumbnail", () => {
  it("keeps the source size when no width is asked for", () => {
    expect(scaleThumbnail(1920, 1080)).toEqual({ width: 1920, height: 1080 });
  });

  it("scales down and keeps the aspect ratio", () => {
    expect(scaleThumbnail(1920, 1080, 640)).toEqual({ width: 640, height: 360 });
  });

  it("never upscales — a 640-wide source asked for 1280 stays 640", () => {
    expect(scaleThumbnail(640, 360, 1280)).toEqual({ width: 640, height: 360 });
  });
});

/* ── Naming ────────────────────────────────────────────────────────────── */

describe("formatFrameTimestamp", () => {
  it("pads minutes and seconds to a fixed width", () => {
    expect(formatFrameTimestamp(0)).toBe("00m00.000s");
    expect(formatFrameTimestamp(3.5)).toBe("00m03.500s");
    expect(formatFrameTimestamp(65.25)).toBe("01m05.250s");
    expect(formatFrameTimestamp(3599.999)).toBe("59m59.999s");
  });

  it("treats an unreadable time as zero rather than printing NaN into a filename", () => {
    expect(formatFrameTimestamp(Number.NaN)).toBe("00m00.000s");
    expect(formatFrameTimestamp(-4)).toBe("00m00.000s");
  });
});

describe("frameFileName", () => {
  it("carries a zero-padded index AND the frame's timestamp", () => {
    expect(frameFileName(7, 3.5, 300, "png")).toBe("frame-007-00m03.500s.png");
  });

  it("pads wide enough that a 300-file ZIP sorts in capture order", () => {
    // Plain string sort is what an unzipper and a file browser both do.
    // Unpadded, `frame-10` and `frame-100` sort BEFORE `frame-2` and the strip
    // comes out shuffled; padded, the byte order and the capture order agree.
    const names = [2, 10, 100, 300].map((i) => frameFileName(i, i, 300, "png"));
    expect([...names].sort()).toEqual(names);
  });

  it("widens the padding when the run needs a fourth digit", () => {
    expect(frameFileName(7, 0, 1200, "png")).toBe("frame-0007-00m00.000s.png");
  });

  it("writes .jpg for JPEG, matching the PDF image tools", () => {
    expect(frameFileName(1, 0, 4, "jpeg")).toBe("frame-001-00m00.000s.jpg");
    expect(frameFileName(1, 0, 4, "webp")).toBe("frame-001-00m00.000s.webp");
  });
});

describe("framesZipName / thumbnailFileName", () => {
  it("names the archive after the source", () => {
    expect(framesZipName("holiday.mp4")).toBe("holiday-frames.zip");
    expect(framesZipName("my.cool.clip.mov")).toBe("my.cool.clip-frames.zip");
  });

  it("names a thumbnail after the source and the moment it came from", () => {
    expect(thumbnailFileName("holiday.mp4", 3.5, "jpeg")).toBe("holiday-frame-00m03.500s.jpg");
  });
});

describe("frameCapNotice", () => {
  const result = (over: Partial<ExtractFramesResult>): ExtractFramesResult => ({
    blob: new Blob(),
    fileName: "holiday-frames.zip",
    originalSize: 10,
    newSize: 10,
    frames: [],
    requestedFrames: 10,
    capped: false,
    durationSeconds: 10,
    ...over,
  });

  it("says nothing when nothing was capped", () => {
    expect(frameCapNotice(result({}), 300)).toBeNull();
  });

  it("names the request, the ceiling and how far the ZIP actually reaches", () => {
    const notice = frameCapNotice(
      result({
        capped: true,
        requestedFrames: 3600,
        durationSeconds: 3600,
        frames: [
          { index: 1, timeSeconds: 0, blob: new Blob(), fileName: "a" },
          { index: 2, timeSeconds: 299, blob: new Blob(), fileName: "b" },
        ],
      }),
      300,
    );
    expect(notice).toContain("3600");
    expect(notice).toContain("300");
    expect(notice).toContain("04m59.000s");
  });
});

/* ── The ZIP ───────────────────────────────────────────────────────────── */

describe("zipFrames", () => {
  it("puts every frame in the archive under its own name", async () => {
    const blob = await zipFrames([
      { fileName: "frame-001-00m00.000s.png", blob: new Blob([new Uint8Array([1])]) },
      { fileName: "frame-002-00m01.000s.png", blob: new Blob([new Uint8Array([2, 3])]) },
    ]);
    expect(blob.size).toBeGreaterThan(0);
    expect(await zipEntryNames(blob)).toEqual([
      "frame-001-00m00.000s.png",
      "frame-002-00m01.000s.png",
    ]);
  });
});

/* ── extractVideoFrames ────────────────────────────────────────────────── */

describe("extractVideoFrames", () => {
  it("returns one frame per planned moment, zipped and named", async () => {
    clip(5);
    const result = await extractVideoFrames(file(), { ...EXTRACT_DEFAULTS, quality: 0.8 });

    expect(captureVideoFrames.mock.calls[0][1]).toEqual({
      times: [0, 1, 2, 3, 4],
      width: 1280,
      height: 720,
      mime: "image/png",
      quality: 0.8,
    });
    expect(result.frames).toHaveLength(5);
    expect(result.requestedFrames).toBe(5);
    expect(result.capped).toBe(false);
    expect(result.durationSeconds).toBe(5);
    expect(result.warnings).toBeUndefined();
    expect(result.fileName).toBe("holiday-frames.zip");
    expect(result.originalSize).toBe(file().size);
    expect(result.newSize).toBe(result.blob.size);
    expect(await zipEntryNames(result.blob)).toEqual(result.frames.map((f) => f.fileName).sort());
  });

  it("records each frame's REAL timestamp, not the moment the plan asked for", async () => {
    // 23.976 fps (NTSC): no frame starts AT 1.000 s, so the picture showing
    // then is one that began just before it, and the name follows the picture.
    clip(3);
    framesAt(24000 / 1001);
    const second = (await extractVideoFrames(file(), EXTRACT_DEFAULTS)).frames[1];
    expect(second.timeSeconds).toBeLessThan(1);
    expect(second.timeSeconds).toBeGreaterThan(0.95);
    expect(second.fileName).toBe(`frame-002-${formatFrameTimestamp(second.timeSeconds)}.png`);
  });

  it("STOPS AT maxFrames and reports the cap rather than truncating quietly", async () => {
    clip(60);
    const result = await extractVideoFrames(file(), {
      ...EXTRACT_DEFAULTS,
      intervalSeconds: 0.5,
      maxFrames: 3,
    });
    // Only those three are decoded, not the whole minute.
    expect(captureVideoFrames.mock.calls[0][1].times).toEqual([0, 0.5, 1]);
    expect(result.requestedFrames).toBe(120);
    expect(result.frames).toHaveLength(3);
    expect(result.capped).toBe(true);
    expect(await zipEntryNames(result.blob)).toHaveLength(3);
    // And the sentence the page prints is derived from the same result.
    expect(frameCapNotice(result, 3)).toContain("120");
  });

  it("says so when the source has no distinct frame as often as the interval asks", async () => {
    // A 1 fps timelapse asked for a frame every 0.25 s: three of every four
    // planned moments fall inside a picture already saved.
    clip(4);
    framesAt(1);
    const result = await extractVideoFrames(file(), { ...EXTRACT_DEFAULTS, intervalSeconds: 0.25 });
    expect(result.requestedFrames).toBe(16);
    expect(result.frames).toHaveLength(4);
    expect(result.warnings?.join(" ")).toMatch(/already been saved/i);
    expect(result.warnings?.join(" ")).toContain("4 frames were saved instead of 16");
  });

  it("says so when the sound outlasts the pictures, instead of repeating the last one", async () => {
    // The checked-in sample is this case: 2.000 s of picture, 2.090 s of sound.
    clip(2.09, { pictureEndSeconds: 2 });
    const result = await extractVideoFrames(file(), EXTRACT_DEFAULTS);
    expect(captureVideoFrames.mock.calls[0][1].times).toEqual([0, 1]);
    const said = result.warnings?.join(" ") ?? "";
    expect(said).toMatch(/last 1 of the 3 planned frames are missing/i);
    expect(said).toMatch(/ran out of pictures/i);
  });

  it("refuses to hand back an empty archive when nothing was captured", async () => {
    captureVideoFrames.mockResolvedValue([]);
    await expect(extractVideoFrames(file(), EXTRACT_DEFAULTS)).rejects.toThrow(
      /No frames were captured/i,
    );
  });

  it("names the files after what the canvas ACTUALLY wrote, not what was asked for", async () => {
    encodableTypes = new Set(["image/png", "image/jpeg"]);
    const result = await extractVideoFrames(file(), { ...EXTRACT_DEFAULTS, format: "webp" });
    expect(result.frames.every((f) => f.fileName.endsWith(".png"))).toBe(true);
    expect(result.warnings?.join(" ")).toMatch(/can't encode WEBP/i);
  });

  it("bands the decode into the first 90% and lets only the ZIP report 100", async () => {
    const worker = captureVideoFrames.getMockImplementation()!;
    captureVideoFrames.mockImplementation(async (f, settings, ctx) => {
      for (const pct of [10, 50, 95, 100]) ctx.onProgress(pct);
      return worker(f, settings, ctx);
    });
    const seen: number[] = [];
    await extractVideoFrames(file(), EXTRACT_DEFAULTS, { onProgress: (p) => seen.push(p) });
    expect(seen).toEqual([9, 45, 86, 90, 100]);
  });
});

/* ── captureVideoThumbnail ─────────────────────────────────────────────── */

describe("captureVideoThumbnail", () => {
  it("reports the picture's real time and the real output size", async () => {
    clip(30, { width: 1920, height: 1080 });
    framesAt(12.5);
    const result = await captureVideoThumbnail(file(), {
      timeSeconds: 12.05,
      format: "jpeg",
      width: 640,
    });
    expect(result.timeSeconds).toBeCloseTo(12, 5);
    expect(result).toMatchObject({ width: 640, height: 360 });
    expect(result.fileName).toBe("holiday-frame-00m12.000s.jpg");
    expect(result.newSize).toBe(result.blob.size);
  });

  it.each([
    [60, 30],
    [29.9, 29.9],
    [-5, 0],
    [Number.NaN, 0],
  ])("a request for %s s asks for the picture at %s s", async (timeSeconds, asked) => {
    clip(30);
    await captureVideoThumbnail(file(), { timeSeconds, format: "png" });
    expect(captureVideoFrames.mock.calls[0][1].times).toEqual([asked]);
  });

  it("keeps the source size rather than upscaling to the requested width", async () => {
    clip(10, { width: 640, height: 360 });
    const result = await captureVideoThumbnail(file(), {
      timeSeconds: 1,
      format: "png",
      width: 1920,
    });
    expect(result).toMatchObject({ width: 640, height: 360 });
  });

  it("fails loudly when there was no picture", async () => {
    captureVideoFrames.mockResolvedValue([]);
    await expect(
      captureVideoThumbnail(file(), { timeSeconds: 5, format: "png" }),
    ).rejects.toThrow(/No frame was presented/i);
  });

  it("names the file after what the canvas actually wrote", async () => {
    encodableTypes = new Set(["image/png"]);
    const result = await captureVideoThumbnail(file(), { timeSeconds: 2, format: "jpeg" });
    expect(result.fileName.endsWith(".png")).toBe(true);
    expect(result.warnings?.join(" ")).toMatch(/can't encode JPEG/i);
  });
});
