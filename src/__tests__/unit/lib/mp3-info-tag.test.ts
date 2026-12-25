import { describe, expect, it } from "vitest";
import { buildMp3InfoFrame } from "@/lib/tools/mp3-info-tag";

/** `count` empty 128 kbps, 44.1 kHz stereo frames: 417 bytes, or 418 when padded. */
function frames(count: number): Uint8Array {
  const parts: number[] = [];
  for (let i = 0; i < count; i++) {
    const padded = i % 25 !== 0;
    parts.push(0xff, 0xfb, padded ? 0x92 : 0x90, 0x64, ...new Array<number>(padded ? 414 : 413).fill(0));
  }
  return Uint8Array.from(parts);
}

/** Cut a stream at awkward places, the way the encoder hands it over. */
const inPieces = (all: Uint8Array) => [all.subarray(0, 1), all.subarray(1, 700), all.subarray(700, 701), all.subarray(701)];
const textAt = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

describe("buildMp3InfoFrame", () => {
  it("counts the frames and says how much of each end is padding", () => {
    const stream = frames(10);
    const samples = 10 * 1152 - 576 - 1300;
    const tag = buildMp3InfoFrame(inPieces(stream), samples, 44100)!;

    // A frame of its own, same rate and channels, so a player that ignores the
    // tag plays 26 ms of nothing instead of losing its place.
    expect(tag).toHaveLength(417);
    expect(Array.from(tag.subarray(0, 4))).toEqual([0xff, 0xfb, 0x90, 0x64]);
    expect(textAt(tag, 36, 4)).toBe("Info");
    const view = new DataView(tag.buffer);
    expect(view.getUint32(44)).toBe(10);
    expect(view.getUint32(48)).toBe(stream.length + tag.length);
    expect(textAt(tag, 156, 9)).toBe("LAME3.100");
    const packed = (tag[177] << 16) | (tag[178] << 8) | tag[179];
    expect([packed >> 12, packed & 0xfff]).toEqual([576, 1300]);
  });

  it("measures the length at the rate LAME wrote, not the one it was given", () => {
    const outSamples = 10 * 1152 - 576 - 1000;
    const tag = buildMp3InfoFrame([frames(10)], outSamples * 2, 88200)!;
    expect(((tag[178] & 15) << 8) | tag[179]).toBe(1000);
  });

  it("uses a bigger frame when the audio's own is too small for the tag", () => {
    // 32 kbps, 44.1 kHz mono: 104 bytes a frame, and the tag needs 177.
    const frame = [0xff, 0xfb, 0x10, 0xc4, ...new Array<number>(100).fill(0)];
    const tag = buildMp3InfoFrame([Uint8Array.from([...frame, ...frame, ...frame])], 3 * 1152 - 576 - 700, 44100)!;
    expect(tag.length).toBeGreaterThanOrEqual(177);
    expect(textAt(tag, 21, 4)).toBe("Info");
    expect(tag[3]).toBe(0xc4);
  });

  it("stays out of the way when the stream is not what it expects", () => {
    expect(buildMp3InfoFrame([], 0, 44100)).toBeNull();
    expect(buildMp3InfoFrame([Uint8Array.from([1, 2, 3, 4, 5])], 100, 44100)).toBeNull();
    // More samples than the frames can hold.
    expect(buildMp3InfoFrame([frames(2)], 10_000, 44100)).toBeNull();
  });
});
