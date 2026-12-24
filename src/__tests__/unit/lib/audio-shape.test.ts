import { describe, expect, it } from "vitest";
import { fadeGain } from "@/lib/tools/audio-fade";
import { changeAudioSpeed, speedChange } from "@/lib/tools/audio-shape";

describe("fades", () => {
  it("start and end in silence and leave the middle alone", () => {
    expect(fadeGain(0, 1000, 100, 200)).toBe(0);
    expect(fadeGain(1000, 1000, 100, 200)).toBe(0);
    for (const at of [100, 500, 800]) expect(fadeGain(at, 1000, 100, 200)).toBe(1);
  });
  it("only ever rise, then only ever fall", () => {
    const gains = Array.from({ length: 1001 }, (_, i) => fadeGain(i, 1000, 300, 300));
    for (let i = 1; i <= 300; i++) expect(gains[i]).toBeGreaterThan(gains[i - 1]);
    for (let i = 701; i <= 1000; i++) expect(gains[i]).toBeLessThan(gains[i - 1]);
  });
  it("do nothing at zero length", () => {
    expect([0, 1, 1000].map((at) => fadeGain(at, 1000, 0, 0))).toEqual([1, 1, 1]);
  });
  it("overlap when they are longer than the recording", () => {
    expect(fadeGain(500, 1000, 2000, 2000)).toBeLessThan(1);
    expect(fadeGain(500, 1000, 2000, 2000)).toBeGreaterThan(0);
  });
});

describe("speed and pitch", () => {
  it("counts twelve semitones to the octave", () => {
    expect(speedChange({ speed: 1, semitones: 12, pitchFollows: false })).toEqual({ speed: 1, pitch: 2 });
    expect(speedChange({ speed: 1.5, semitones: 0, pitchFollows: false })).toEqual({ speed: 1.5, pitch: 1 });
  });
  it("ties the two together when asked", () => {
    expect(speedChange({ speed: 1.5, semitones: 7, pitchFollows: true })).toEqual({ speed: 1.5, pitch: 1.5 });
  });
  it("refuses a speed outside the range", async () => {
    const options = { speed: 9, semitones: 0, pitchFollows: false, format: "mp3" } as const;
    await expect(changeAudioSpeed(new File([], "a.mp3"), options)).rejects.toThrow(/Choose a speed/);
  });
});
