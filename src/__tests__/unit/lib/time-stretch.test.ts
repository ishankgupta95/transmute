import { describe, expect, it } from "vitest";
import { changeSpeed, resampleBy, Resampler, TimeStretcher } from "@/lib/tools/time-stretch";

const RATE = 44_100;
const tone = (hz: number, seconds: number, gain = 0.5) =>
  Float32Array.from({ length: RATE * seconds }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / RATE));

/** Pitch from upward zero crossings, away from both ends. */
function pitchOf(s: Float32Array): number {
  const from = Math.floor(s.length * 0.1);
  const to = Math.floor(s.length * 0.9);
  let first = -1;
  let last = -1;
  let n = 0;
  for (let i = from + 1; i < to; i++) {
    if (s[i - 1] < 0 && s[i] >= 0) {
      const at = i - s[i] / (s[i] - s[i - 1]);
      if (first < 0) first = at;
      else n++;
      last = at;
    }
  }
  return (n * RATE) / (last - first);
}
const level = (s: Float32Array) => {
  const mid = s.subarray(s.length * 0.1, s.length * 0.9);
  return Math.sqrt(mid.reduce((a, v) => a + v * v, 0) / mid.length);
};

describe("changeSpeed", () => {
  it.each([0.5, 0.8, 1.25, 1.5, 2, 3])("%sx changes the length and nothing else", (speed) => {
    const source = tone(440, 3);
    const [out] = changeSpeed([source], RATE, { speed, pitch: 1 });
    expect(out.length).toBe(Math.round(source.length / speed));
    expect(pitchOf(out)).toBeCloseTo(440, -0.5);
    expect(Math.abs(level(out) / level(source) - 1)).toBeLessThan(0.03);
  });

  it.each([-12, -5, 4, 12])("%s semitones moves the pitch and keeps the length", (semitones) => {
    const source = tone(330, 3);
    const pitch = 2 ** (semitones / 12);
    const [out] = changeSpeed([source], RATE, { speed: 1, pitch });
    expect(Math.abs(out.length - source.length)).toBeLessThan(3);
    expect(Math.abs(pitchOf(out) / (330 * pitch) - 1)).toBeLessThan(0.01);
  });

  it("lets the pitch follow the speed when they are equal", () => {
    const [out] = changeSpeed([tone(300, 2)], RATE, { speed: 1.5, pitch: 1.5 });
    expect(out.length).toBe(Math.round((RATE * 2) / 1.5));
    expect(pitchOf(out)).toBeCloseTo(450, 0);
  });

  it("keeps the two sides of a stereo recording in step", () => {
    const left = tone(440, 2);
    const right = left.map((v) => -v);
    const [l, r] = changeSpeed([left, right.slice()], RATE, { speed: 1.3, pitch: 1 });
    // Perfectly out of phase in, perfectly out of phase out.
    expect(Math.max(...l.map((v, i) => Math.abs(v + r[i])))).toBeLessThan(1e-6);
  });

  it("puts a click where the new speed says it belongs", () => {
    const source = new Float32Array(RATE * 4);
    for (let i = 0; i < 400; i++) source[RATE * 3 + i] = Math.sin(i / 5) * (1 - i / 400);
    const [out] = changeSpeed([source], RATE, { speed: 1.5, pitch: 1 });
    let loudest = 0;
    out.forEach((v, i) => (Math.abs(v) > Math.abs(out[loudest]) ? (loudest = i) : 0));
    expect(Math.abs(loudest / RATE - 2)).toBeLessThan(0.03);
  });

  it("survives something shorter than one piece", () => {
    const [out] = changeSpeed([tone(440, 1).subarray(0, 300)], RATE, { speed: 2, pitch: 1 });
    expect(out.length).toBe(150);
    expect(out.every(Number.isFinite)).toBe(true);
  });
});

describe("TimeStretcher", () => {
  it("gives the same sound however the source is cut up", () => {
    const source = tone(523, 2);
    const run = (size: number) => {
      const s = new TimeStretcher(1, RATE, 1.4);
      const parts: number[] = [];
      for (let i = 0; i < source.length; i += size) parts.push(...s.push([source.subarray(i, i + size)])[0]);
      parts.push(...s.flush()[0]);
      return parts;
    };
    expect(run(1024)).toEqual(run(50_000));
    expect(run(1024)).toHaveLength(Math.round(source.length / 1.4));
  });
});

describe("resampleBy", () => {
  it("drops notes that would fold back instead of whistling", () => {
    // 15 kHz read at double speed would be 30 kHz: past what 44.1 kHz can hold.
    expect(level(resampleBy(tone(15_000, 1), 2))).toBeLessThan(0.01);
    expect(level(resampleBy(tone(5_000, 1), 2))).toBeCloseTo(level(tone(5_000, 1)), 2);
  });

  it("joins pieces without a seam", () => {
    const source = tone(700, 1);
    const r = new Resampler(1.37);
    const parts: number[] = [];
    for (let i = 0; i < source.length; i += 3000) parts.push(...r.push(source.subarray(i, i + 3000)));
    parts.push(...r.flush());
    expect(parts).toEqual(Array.from(resampleBy(source, 1.37)));
    expect(parts).toHaveLength(Math.round(source.length / 1.37));
  });
});

/** Share of a sound's energy within 10 Hz of the notes it should hold, over 0.3 s. */
function shareAt(samples: Float32Array, notes: number[]): number {
  const n = Math.floor(0.3 * RATE);
  const from = Math.floor(0.6 * RATE);
  const windowed = Array.from({ length: n }, (_, i) => samples[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)));
  let near = 0;
  for (const note of notes) {
    for (let k = Math.round(((note - 10) * n) / RATE); k <= Math.round(((note + 10) * n) / RATE); k++) {
      let re = 0;
      let im = 0;
      windowed.forEach((v, i) => {
        re += v * Math.cos((2 * Math.PI * k * i) / n);
        im += v * Math.sin((2 * Math.PI * k * i) / n);
      });
      near += (2 * (re * re + im * im)) / n;
    }
  }
  return near / windowed.reduce((sum, v) => sum + v * v, 0);
}

describe("how clean the result is", () => {
  const notes = (...hz: number[]) =>
    Float32Array.from({ length: RATE * 2 }, (_, i) =>
      hz.reduce((sum, f) => sum + (0.5 / hz.length) * Math.sin((2 * Math.PI * f * i) / RATE), 0),
    );
  const sounds: [string, number[], number[]][] = [
    ["a chord", [261.6, 329.6, 392], [261.6, 329.6, 392]],
    ["a different note in each ear", [440], [554.37]],
    ["bass under a high note", [80, 2000], [80, 2000]],
  ];
  // Measured 2026-12-24: 0.988 at worst (bass and high note, an octave up).
  it.each(sounds)("keeps %s on its notes", (_, left, right) => {
    for (const [speed, pitch] of [[0.5, 1], [2, 1], [1, 2], [1, 0.5]]) {
      const out = changeSpeed([notes(...left), notes(...right)], RATE, { speed, pitch });
      expect(shareAt(out[0], left.map((f) => f * pitch))).toBeGreaterThan(0.97);
      expect(shareAt(out[1], right.map((f) => f * pitch))).toBeGreaterThan(0.97);
    }
  });
});
