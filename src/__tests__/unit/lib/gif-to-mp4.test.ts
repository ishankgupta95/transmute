import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { decodeAnimation, closeFrames, addPacket, pickH264Config } = vi.hoisted(() => ({
  decodeAnimation: vi.fn(),
  closeFrames: vi.fn(),
  addPacket: vi.fn(),
  pickH264Config: vi.fn(),
}));

vi.mock("@/lib/tools/gif-decode", () => ({ decodeAnimation, closeFrames }));
vi.mock("@/lib/tools/video-utils", () => ({ assertWebCodecsSupported: vi.fn(), pickH264Config }));
vi.mock("mediabunny", () => ({
  BufferTarget: class {
    buffer = new ArrayBuffer(8);
  },
  EncodedPacket: class {
    constructor(
      public data: Uint8Array,
      public type: string,
      public timestamp: number,
      public duration: number,
    ) {}
  },
  EncodedVideoPacketSource: class {
    add = addPacket;
  },
  Mp4OutputFormat: class {},
  Output: class {
    addVideoTrack = vi.fn();
    start = vi.fn();
    finalize = vi.fn();
  },
}));

import {
  evenSize,
  frameTimeline,
  gifToMp4,
  pickBitrate,
  SINGLE_FRAME_MESSAGE,
  UNREADABLE_GIF_MESSAGE,
  videoSamples,
} from "@/lib/tools/gif-to-mp4";

/** An encoder that answers every frame, unless a test tells it to misbehave. */
let encoderMode: "ok" | "error" | "stall" | "drop" = "ok";
const encoders: FakeEncoder[] = [];
const videoFrames: { close: ReturnType<typeof vi.fn> }[] = [];

class FakeEncoder {
  state = "unconfigured";
  encodeQueueSize = 0;
  ondequeue: (() => void) | null = null;
  count = 0;
  close = vi.fn(() => {
    this.state = "closed";
  });
  constructor(private init: VideoEncoderInit) {
    encoders.push(this);
  }
  configure() {
    this.state = "configured";
  }
  encode(frame: { timestamp: number }) {
    const n = this.count++;
    if (encoderMode === "error" && n === 1) {
      this.encodeQueueSize = 9;
      setTimeout(() => this.init.error(new DOMException("encoder exploded")), 0);
      return;
    }
    if (encoderMode === "stall") {
      this.encodeQueueSize = 9; // and `ondequeue` never fires
      return;
    }
    if (encoderMode === "drop" && n === 1) return;
    this.init.output(
      {
        byteLength: 1,
        type: n === 0 ? "key" : "delta",
        timestamp: frame.timestamp,
        copyTo: () => {},
      } as unknown as EncodedVideoChunk,
      n === 0 ? ({ decoderConfig: { codec: "avc1" } } as EncodedVideoChunkMetadata) : undefined,
    );
  }
  flush = vi.fn(async () => {});
}

const gifFile = () => new File([new Uint8Array(50_000)], "party.gif", { type: "image/gif" });
const decoded = (delays: number[], width = 64, height = 48) => ({
  frames: delays.map((delayMs) => ({ bitmap: { close: vi.fn() }, delayMs })),
  width,
  height,
  animated: delays.length > 1,
});
const OPTIONS = { loops: 1, background: "#ffffff" };

beforeEach(() => {
  encoderMode = "ok";
  encoders.length = 0;
  videoFrames.length = 0;
  vi.clearAllMocks();
  pickH264Config.mockImplementation(async (base) => ({ codec: "avc1.640034", ...base }));
  vi.stubGlobal("VideoEncoder", FakeEncoder);
  vi.stubGlobal(
    "VideoFrame",
    class {
      timestamp: number;
      close = vi.fn();
      constructor(_: unknown, init: { timestamp: number }) {
        this.timestamp = init.timestamp;
        videoFrames.push(this);
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    canvas: { width: 64, height: 48 },
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const expectAllReleased = () => {
  expect(closeFrames).toHaveBeenCalledTimes(1);
  expect(videoFrames.length).toBeGreaterThan(0);
  for (const f of videoFrames) expect(f.close).toHaveBeenCalledTimes(1);
  for (const e of encoders) expect(e.close).toHaveBeenCalledTimes(1);
};

describe("gif-to-mp4 timing", () => {
  it("starts each frame where the delays before it end", () => {
    expect(frameTimeline([80, 200, 40])).toEqual({ startsMs: [0, 80, 280], totalMs: 320 });
  });

  it("gives every frame its own length, the last one included", () => {
    expect(videoSamples([80, 600])).toEqual([
      { startUs: 0, durationUs: 80_000 },
      { startUs: 80_000, durationUs: 600_000 },
    ]);
  });

  it("rounds odd sides up by one pixel only", () => {
    expect([100, 101].map(evenSize)).toEqual([100, 102]);
  });

  it("repeats the same samples for each loop, shifted by the full length", async () => {
    decodeAnimation.mockResolvedValue(decoded([80, 600]));
    const out = await gifToMp4(gifFile(), { ...OPTIONS, loops: 2 });
    expect(out).toMatchObject({ fileName: "party.mp4", frameCount: 2, durationMs: 1360 });
    expect(addPacket.mock.calls.map(([p]) => [p.type, p.timestamp, p.duration])).toEqual([
      ["key", 0, 0.08],
      ["delta", 0.08, 0.6],
      ["key", 0.68, 0.08],
      ["delta", 0.76, 0.6],
    ]);
    expectAllReleased();
  });
});

describe("gif-to-mp4 bitrate", () => {
  const base = { width: 640, height: 480, frameCount: 30, totalMs: 2000 };
  it("stays under the source's own rate, but not under the floor", () => {
    expect(pickBitrate({ ...base, sourceBytes: 5_000_000 })).toBe(691_200);
    expect(pickBitrate({ ...base, sourceBytes: 100_000 })).toBe(360_000);
    expect(pickBitrate({ ...base, sourceBytes: 1_000 })).toBe(250_000);
  });
  it("gives a slow slideshow enough bits for each picture", () => {
    const slow = pickBitrate({ ...base, frameCount: 2, totalMs: 4000, sourceBytes: 50_000_000 });
    expect(slow).toBe(368_640);
  });
});

describe("gif-to-mp4 refusals and clean-up", () => {
  it("refuses a still GIF and releases it", async () => {
    decodeAnimation.mockResolvedValue(decoded([100]));
    await expect(gifToMp4(gifFile(), OPTIONS)).rejects.toThrow(SINGLE_FRAME_MESSAGE);
    expect(closeFrames).toHaveBeenCalledTimes(1);
  });

  it("puts a decoder's own error into plain words", async () => {
    decodeAnimation.mockRejectedValue(new Error("Invalid GIF 87a/89a header."));
    await expect(gifToMp4(gifFile(), OPTIONS)).rejects.toThrow(UNREADABLE_GIF_MESSAGE);
  });

  it("names the size when it is outside what H.264 can hold", async () => {
    decodeAnimation.mockResolvedValue(decoded([100, 100], 6000, 4000));
    await expect(gifToMp4(gifFile(), OPTIONS)).rejects.toThrow(/6000×4000.*Resize GIF/);
    decodeAnimation.mockResolvedValue(decoded([100, 100], 8, 40));
    await expect(gifToMp4(gifFile(), OPTIONS)).rejects.toThrow(/at least 16 pixels/);
  });

  it.each([0, 11, 1.5, Number.NaN])("rejects a loop count of %s", async (loops) => {
    await expect(gifToMp4(gifFile(), { ...OPTIONS, loops })).rejects.toThrow(/loop count/);
  });

  it("surfaces the encoder's own error and releases everything", async () => {
    encoderMode = "error";
    decodeAnimation.mockResolvedValue(decoded([50, 50, 50]));
    await expect(gifToMp4(gifFile(), OPTIONS)).rejects.toThrow("encoder exploded");
    expectAllReleased();
  });

  it("makes no file when the encoder skips a frame", async () => {
    encoderMode = "drop";
    decodeAnimation.mockResolvedValue(decoded([50, 50, 50]));
    await expect(gifToMp4(gifFile(), OPTIONS)).rejects.toThrow(/skipped some frames/);
    expectAllReleased();
  });

  it("wakes a stalled encoder on cancel and releases everything", async () => {
    encoderMode = "stall";
    decodeAnimation.mockResolvedValue(decoded([50, 50, 50]));
    const controller = new AbortController();
    const run = gifToMp4(gifFile(), OPTIONS, { signal: controller.signal });
    setTimeout(() => controller.abort(), 5);
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expectAllReleased();
  });
});
