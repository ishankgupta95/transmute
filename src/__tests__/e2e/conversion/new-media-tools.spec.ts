import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { convert, probeVideoInPage, SAMPLES } from "./support";
import {
  audioLevelsInPage,
  audioTonesInPage,
  compareVideoToSource,
  diffGrids,
  DYAD,
  expectDyad,
  expectTones,
  expectVideoMatches,
  videoFramesInPage,
} from "./fidelity";
import { readMp3Tags } from "../../../lib/tools/id3";

/**
 * Crop, resize, speed and subtitles for video; speed, fades and tags for audio.
 *
 * The source clip is 320x240, 24 fps, 2 s: a hue sweep with a white block that
 * moves right, A (440 Hz) on the left and C# (554 Hz) on the right. So a wrong
 * region, a wrong moment, a wrong pitch and a swapped channel all read apart.
 */

const chip = (page: Page, group: string, label: string) =>
  page.getByRole("group", { name: group, exact: true }).getByRole("button", { name: label, exact: true });

/** The clip's pictures last 2 s; its AAC sound, and so the file, 2.09 s. */
const CLIP_SECONDS = 2.09;

/** Set a slider the way the keyboard does. */
async function slide(page: Page, name: string | RegExp, value: number) {
  await page.getByRole("slider", { name }).fill(String(value));
}

/** One region of a 64x48 grid of the source, 5 source pixels to a cell. */
function region(rgb: number[], x: number, y: number, w: number, h: number): number[] {
  const out: number[] = [];
  for (let row = y; row < y + h; row++) out.push(...rgb.slice((row * 64 + x) * 3, (row * 64 + x + w) * 3));
  return out;
}

test("crop-video keeps exactly the frame that was drawn, for the whole clip", async ({ page }) => {
  const source = await SAMPLES.mp4();
  const { name, bytes } = await convert(page, {
    slug: "crop-video",
    input: source,
    action: /^Crop video/,
    setup: async (p) => {
      const box = (label: string) => p.getByLabel(label, { exact: true });
      await expect(box("From left")).toBeVisible({ timeout: 30_000 });
      for (const [label, value] of [["Width", 160], ["Height", 120], ["From left", 80], ["From top", 40]] as const) {
        await box(label).fill(String(value));
        await box(label).blur();
      }
      await expect(box("From left")).toHaveValue("80");
      await expect(box("Width")).toHaveValue("160");
    },
  });
  expect(name).toBe("sample-video-cropped.mp4");
  const out = await videoFramesInPage(page, bytes, "video/mp4", [0.3, 1, 1.7], { width: 32, height: 24 });
  expect([out.width, out.height]).toEqual([160, 120]);
  expect(out.duration).toBeCloseTo(CLIP_SECONDS, 1);

  for (const frame of out.frames) {
    const near = [-2, -1, 0, 1, 2].map((k) => frame.t + k / 24);
    const src = await videoFramesInPage(page, source.buffer, "video/mp4", near);
    const best = (x: number, y: number) =>
      Math.min(...src.frames.map((f) => diffGrids(region(f.rgb, x, y, 32, 24), frame.rgb, { width: 32, height: 24 }).mae));
    const right = best(16, 8);
    expect(right, `at ${frame.t} s the picture is not the region asked for`).toBeLessThan(12);
    // The control: the same size taken 20 source pixels away is a worse match.
    expect(best(20, 8), `at ${frame.t} s a shifted region matches as well`).toBeGreaterThan(right * 1.3);
  }
  await expectDyad(page, bytes, { label: "crop-video audio" });
});

test("resize-video changes the size and nothing else", async ({ page }) => {
  const source = await SAMPLES.mp4();
  const { bytes } = await convert(page, {
    slug: "resize-video",
    input: source,
    action: /^Resize video/,
    setup: (p) => chip(p, "Size", "360p").click(),
  });
  const { matches, output } = await compareVideoToSource(
    page,
    { bytes: source.buffer, mime: "video/mp4" },
    { bytes, mime: "video/mp4" },
    { outTimes: [0.2, 1, 1.8] },
  );
  expect([output.width, output.height]).toEqual([480, 360]);
  expect(output.duration).toBeCloseTo(CLIP_SECONDS, 1);
  expectVideoMatches(matches, { label: "resize-video" });
  await expectDyad(page, bytes, { label: "resize-video audio" });
});

test.describe("video-speed-changer", () => {
  for (const [label, speed, seconds] of [["2×", 2, 1], ["0.5×", 0.5, 4]] as const) {
    test(`${label} shows every moment at its new time and keeps the pitch`, async ({ page }) => {
      const source = await SAMPLES.mp4();
      const { bytes } = await convert(page, {
        slug: "video-speed-changer",
        input: source,
        action: /^Change speed/,
        setup: (p) => chip(p, "Speed", label).click(),
      });
      const { matches, output } = await compareVideoToSource(
        page,
        { bytes: source.buffer, mime: "video/mp4" },
        { bytes, mime: "video/mp4" },
        { outTimes: [0.2, 0.5, 0.8].map((part) => part * seconds), map: (t) => t * speed },
      );
      expect(output.duration).toBeCloseTo(CLIP_SECONDS / speed, 1);
      expectVideoMatches(matches, { label: `video at ${label}` });
      const tones = await audioTonesInPage(page, bytes, [DYAD.left, DYAD.right], { from: 0.3, to: 0.7 });
      expectTones(tones, [DYAD.left, DYAD.right], { minPurity: 0.75, label: `sound at ${label}` });
    });
  }

  test("moves the pitch only when told to, and can leave the sound out", async ({ page }) => {
    const run = (sound: string) =>
      convert(page, {
        slug: "video-speed-changer",
        input: SOURCE,
        action: /^Change speed/,
        setup: async (p) => {
          await chip(p, "Speed", "2×").click();
          await chip(p, "Sound", sound).click();
        },
      });
    const SOURCE = await SAMPLES.mp4();
    const follows = await run("Pitch follows");
    const tones = await audioTonesInPage(page, follows.bytes, [880, 1108.74], { from: 0.2, to: 0.8 });
    expectTones(tones, [880, 1108.74], { minPurity: 0.75, label: "pitch follows" });
    const silent = await run("No sound");
    await expect(audioTonesInPage(page, silent.bytes, [440])).rejects.toThrow();
  });
});

test("add-subtitles-to-video draws each line for its own time only, and touches nothing else", async ({ page }) => {
  const source = await SAMPLES.mp4();
  const srt = "1\n00:00:00,500 --> 00:00:01,000\nHELLO THERE\n\n2\n00:00:01,500 --> 00:00:01,900\nSECOND\n";
  const { bytes } = await convert(page, {
    slug: "add-subtitles-to-video",
    input: source,
    action: /^Add subtitles/,
    setup: async (p) => {
      const second = p.locator('[data-tool-surface] input[type="file"]').last();
      await second.waitFor({ state: "attached" });
      await second.setInputFiles({ name: "words.srt", mimeType: "text/plain", buffer: Buffer.from(srt) });
      await chip(p, "Behind the words", "Dark box").click();
    },
  });
  const times = [0.25, 0.75, 1.25, 1.7];
  const out = await videoFramesInPage(page, bytes, "video/mp4", times);
  const src = await videoFramesInPage(page, source.buffer, "video/mp4", times.flatMap((t) => [-2, -1, 0, 1, 2].map((k) => t + k / 24)));
  const changed = (i: number, x: number, y: number, w: number, h: number) =>
    Math.min(...[0, 1, 2, 3, 4].map((k) =>
      diffGrids(region(src.frames[i * 5 + k].rgb, x, y, w, h), region(out.frames[i].rgb, x, y, w, h), { width: w, height: h }).mae));
  // The middle of the bottom, where the words go, and everything above it.
  const words = times.map((_, i) => changed(i, 26, 42, 12, 3));
  const rest = times.map((_, i) => changed(i, 0, 0, 64, 36));
  expect(words[0], "words before their time").toBeLessThan(12);
  expect(words[2], "words between the two lines").toBeLessThan(12);
  expect(words[1], "the first line is missing").toBeGreaterThan(25);
  expect(words[3], "the second line is missing").toBeGreaterThan(25);
  for (const r of rest) expect(r, "the picture above the words changed").toBeLessThan(12);
  await expectDyad(page, bytes, { label: "subtitled audio" });
});

test.describe("audio-speed-changer", () => {
  const run = async (page: Page, setup: (p: Page) => Promise<void>) =>
    convert(page, {
      slug: "audio-speed-changer",
      input: await SAMPLES.wav(),
      action: /^Change speed/,
      setup: async (p) => {
        await setup(p);
        await p.getByRole("button", { name: "WAV", exact: true }).click();
      },
    });

  /*
    Short windows on purpose: over 0.3 s a Goertzel bin is a few hertz wide. The
    two channels carry unrelated tones, and slices are joined at one place for
    both so the stereo image holds, which moves each tone by up to a hertz.
    So this says which note is in which ear; how clean it is, `time-stretch.test.ts`
    measures (over 98% of the energy within 10 Hz).
  */
  test("changes the length and leaves the notes", async ({ page }) => {
    const { bytes } = await run(page, (p) => slide(p, /^Speed/, 0.5));
    for (const from of [0.6, 1.9, 3.2]) {
      const tones = await audioTonesInPage(page, bytes, [DYAD.left, DYAD.right], { from, to: from + 0.3 });
      expect(tones.duration).toBeCloseTo(4, 1);
      expectTones(tones, [DYAD.left, DYAD.right], { minPurity: 0.5, label: `half speed at ${from} s` });
    }
  });

  test("changes the notes and leaves the length", async ({ page }) => {
    const { bytes } = await run(page, async (p) => {
      await slide(p, /^Speed/, 1);
      await slide(p, /^Pitch shift/, 12);
    });
    for (const from of [0.4, 1.2]) {
      const tones = await audioTonesInPage(page, bytes, [880, 1108.74], { from, to: from + 0.3 });
      expect(tones.duration).toBeCloseTo(2, 1);
      expectTones(tones, [880, 1108.74], { minPurity: 0.5, label: `an octave up at ${from} s` });
    }
  });
});

test("fade-audio rises, holds and falls", async ({ page }) => {
  const input = await SAMPLES.wav();
  const { bytes } = await convert(page, {
    slug: "fade-audio",
    input,
    action: /^Add fades/,
    setup: async (p) => {
      await slide(p, /^Fade in/, 0.5);
      await slide(p, /^Fade out/, 1);
      await p.getByRole("button", { name: "WAV", exact: true }).click();
    },
  });
  // Middles of the fade in, the untouched stretch and the fade out. The source
  // has 125 ms fades of its own, so its level is read from the same windows.
  const windows = [{ from: 0.2, to: 0.3 }, { from: 0.6, to: 0.9 }, { from: 1.45, to: 1.55 }, { from: 1.75, to: 1.8 }];
  const after = await audioLevelsInPage(page, bytes, windows);
  const before = await audioLevelsInPage(page, input.buffer, windows);
  expect(after.duration).toBeCloseTo(2, 2);
  const share = windows.map((_, i) => after.rms[i][0] / before.rms[i][0]);
  // A quarter-sine curve is at 0.707 half way and at 0.354 with 22.5% to go.
  expect(share[0]).toBeCloseTo(0.707, 1);
  expect(share[1]).toBeCloseTo(1, 2);
  expect(share[2]).toBeCloseTo(0.707, 1);
  expect(share[3]).toBeCloseTo(0.346, 1);
});

test("mp3-tag-editor writes the tags and leaves every byte of sound", async ({ page }) => {
  const input = await SAMPLES.mp3();
  const cover = await SAMPLES.qrPng();
  const { name, bytes } = await convert(page, {
    slug: "mp3-tag-editor",
    input,
    action: /^Save tags/,
    setup: async (p) => {
      await p.getByLabel("Title", { exact: true }).fill("Zoë नमस्ते");
      await p.getByLabel("Artist", { exact: true }).fill("Someone");
      await p.getByLabel("Cover picture file").setInputFiles(cover);
      await expect(p.getByRole("button", { name: "Change picture" })).toBeVisible();
    },
  });
  expect(name).toBe(input.name);
  const file = new Blob([new Uint8Array(bytes)]);
  const after = await readMp3Tags(file);
  const before = await readMp3Tags(new Blob([new Uint8Array(input.buffer)]));
  expect(after.tags).toMatchObject({ title: "Zoë नमस्ते", artist: "Someone" });
  expect(Buffer.from(after.tags.cover?.bytes ?? []).equals(cover.buffer)).toBe(true);
  expect(bytes.subarray(after.from).equals(input.buffer.subarray(before.from))).toBe(true);
  await expectDyad(page, bytes, { label: "tagged mp3" });
});

test("crop-video goes back to the frame after a crop", async ({ page }) => {
  await convert(page, {
    slug: "crop-video",
    input: await SAMPLES.mp4(),
    action: /^Crop video/,
    setup: (p) => chip(p, "Shape", "1:1").click(),
  });
  await page.getByRole("button", { name: "Change the frame" }).click();
  await expect(page.getByLabel("Width", { exact: true })).toHaveValue("192");
  await expect(page.getByLabel("Height", { exact: true })).toHaveValue("192");
  await page.getByRole("button", { name: /^Crop video/ }).click();
  const dl = page.getByRole("button", { name: /^Download / });
  await expect(dl).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), dl.click()]);
  const { readFile } = await import("node:fs/promises");
  const probe = await probeVideoInPage(page, await readFile(await download.path()), "video/mp4");
  expect([probe.width, probe.height]).toEqual([192, 192]);
});
