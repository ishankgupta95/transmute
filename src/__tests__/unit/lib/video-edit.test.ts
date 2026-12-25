import { describe, expect, it } from "vitest";
import { captionsAt, plainCaption } from "@/lib/tools/caption-draw";
import { changeVideoSpeed, evenSide, fitCrop, pictureBitrate, readCaptions } from "@/lib/tools/video-edit";

const text = (body: string, name = "a.srt") => new File([body], name);

describe("sizes H.264 accepts", () => {
  it("are even and inside the limits", () => {
    expect([501, 500, 1, 99999].map(evenSide)).toEqual([502, 500, 32, 8192]);
  });

  it("keep the frame inside the picture", () => {
    expect(fitCrop({ x: -5, y: 700, width: 801, height: 100 }, 1280, 720)).toEqual({ x: 0, y: 620, width: 802, height: 100 });
    // A whole odd-sized picture loses its last line instead of reaching past it.
    expect(fitCrop({ x: 0, y: 0, width: 321, height: 241 }, 321, 241)).toEqual({ x: 0, y: 0, width: 320, height: 240 });
  });
});

describe("the bitrate for a new size", () => {
  const source = { durationSeconds: 10, width: 1920, height: 1080 };
  const at = (w: number, h: number) => pictureBitrate(10_000_000, source, w * h);
  it("falls with the pixels, but by less", () => {
    expect(at(1920, 1080)).toBe(10_000_000);
    expect(at(960, 540)).toBeGreaterThan(2_500_000);
    expect(at(960, 540)).toBeLessThan(5_000_000);
  });
  it("does not chase detail an enlargement cannot add", () => {
    expect(at(7680, 4320)).toBe(15_000_000);
  });
  it("stays usable for a tiny source", () => {
    expect(pictureBitrate(1000, source, 100)).toBe(500_000);
  });
});

it("refuses a speed the engine cannot make", async () => {
  await expect(changeVideoSpeed(text(""), { speed: 0, sound: "pitch" })).rejects.toThrow(/0.25× to 4×/);
  await expect(changeVideoSpeed(text(""), { speed: NaN, sound: "pitch" })).rejects.toThrow();
});

describe("captions", () => {
  it("lose their markup and keep their words", () => {
    expect(plainCaption("{\\an8}<i>Hello</i>\\Nthere &lt;3")).toBe("Hello\nthere <3");
    expect(plainCaption("a < b and c > d")).toBe("a < b and c > d");
  });

  it("show from their start until just before their end", () => {
    const cues = [
      { start: 1, end: 2, text: "one" },
      { start: 1.5, end: 3, text: "two" },
    ];
    expect([0.99, 1, 1.5, 2, 3].map((t) => captionsAt(cues, t))).toEqual(["", "one", "one\ntwo", "two", ""]);
  });

  it("are read from SRT and VTT in seconds, and useless ones are counted", async () => {
    const srt = "1\n00:00:01,500 --> 00:00:02,000\nHi\n\n2\n00:00:03,000 --> 00:00:03,000\nNever\n";
    expect(await readCaptions(text(srt))).toEqual({ cues: [{ start: 1.5, end: 2, text: "Hi" }], skipped: 1 });
    const vtt = "WEBVTT\n\n00:01.500 --> 00:02.000\nHi\n";
    expect((await readCaptions(text(vtt, "a.vtt"))).cues).toEqual([{ start: 1.5, end: 2, text: "Hi" }]);
  });

  it("explain a file that holds none", async () => {
    await expect(readCaptions(text("just a note"))).rejects.toThrow();
  });
});
