import { Buffer } from "node:buffer";
import { expect, test, type Page } from "@playwright/test";
import type { FixtureFile } from "../helpers";
import { videoFramesInPage, type VideoFrames } from "./fidelity";
import {
  captureDownload,
  downloadAffordance,
  parseIsoBmff,
  primaryAction,
  toolError,
  uploadFixture,
  videoTrack,
  watchOffOrigin,
} from "./support";

/**
 * /gif-to-mp4 — the video must BE the animation: the same pictures, in the same
 * order, each on screen for as long as the GIF held it.
 *
 * Every frame is a different solid hue with a white block that steps across it,
 * so a dropped, repeated, reordered or late frame reads as the wrong picture and
 * not as a small error. The delays are deliberately uneven, and the longest is
 * LAST: a muxer that invents the final frame's duration loses half the clip.
 */

type Rgb = [number, number, number];

const DELAYS = [80, 200, 400, 120, 600];
const TOTAL_S = DELAYS.reduce((a, b) => a + b, 0) / 1000;
const HUES: Rgb[] = [
  [200, 40, 40],
  [40, 170, 60],
  [40, 80, 200],
  [210, 170, 30],
  [140, 40, 180],
];
const BLOCK: Rgb = [255, 255, 255];

interface GifSpec {
  width: number;
  height: number;
  delays?: number[];
  /** Pixel (x, y) of frame i; `null` is transparent. */
  pixel?: (x: number, y: number, i: number) => Rgb | null;
}

const blockX = (width: number, i: number) => Math.floor((width * (i + 0.5)) / 6);

function buildGif({ width, height, delays = DELAYS, pixel }: GifSpec): FixtureFile {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { GIFEncoder } = require("gifenc") as typeof import("gifenc");
  const gif = GIFEncoder();
  const at =
    pixel ??
    ((x: number, y: number, i: number): Rgb => {
      const left = blockX(width, i);
      const inBlock = x >= left && x < left + width / 6 && y >= height / 4 && y < height / 2;
      return inBlock ? BLOCK : HUES[i % HUES.length];
    });
  delays.forEach((delay, i) => {
    const palette: Rgb[] = [[0, 0, 0]]; // index 0 is the transparent slot
    const index = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const c = at(x, y, i);
        if (!c) continue;
        let k = palette.findIndex((p, n) => n > 0 && p.every((v, ch) => v === c[ch]));
        if (k < 0) k = palette.push(c) - 1;
        index[y * width + x] = k;
      }
    }
    gif.writeFrame(index, width, height, {
      palette,
      delay,
      transparent: true,
      transparentIndex: 0,
      dispose: 2,
      ...(i === 0 ? { repeat: 0 } : {}),
    });
  });
  gif.finish();
  return { name: "animation.gif", mimeType: "image/gif", buffer: Buffer.from(gif.bytes()) };
}

/** The whole run, watching for FFmpeg and for anything that leaves this origin. */
async function toMp4(
  page: Page,
  fixture: FixtureFile,
  opts: { loops?: number; background?: string } = {},
): Promise<{ name: string; bytes: Buffer; ffmpeg: string[]; offOrigin: ReturnType<typeof watchOffOrigin> }> {
  const ffmpeg: string[] = [];
  const offOrigin = watchOffOrigin(page);
  await page.goto("/gif-to-mp4");
  await uploadFixture(page, fixture);
  page.on("request", (r) => {
    if (/ffmpeg/i.test(r.url())) ffmpeg.push(r.url());
  });
  if (opts.loops) await page.getByLabel("Loops").selectOption(String(opts.loops));
  if (opts.background) await page.getByLabel("Background colour").fill(opts.background);
  await primaryAction(page, /^Convert to MP4$/).click();
  await expect(downloadAffordance(page), `error: ${await toolError(page)}`).toBeVisible({
    timeout: 60_000,
  });
  return { ...(await captureDownload(page, downloadAffordance(page))), ffmpeg, offOrigin };
}

const cell = (v: VideoFrames, f: number, x: number, y: number): Rgb => {
  const cx = Math.min(v.grid.width - 1, Math.floor(x * v.grid.width));
  const cy = Math.min(v.grid.height - 1, Math.floor(y * v.grid.height));
  const p = (cy * v.grid.width + cx) * 3;
  return v.frames[f].rgb.slice(p, p + 3) as Rgb;
};

function expectNear(actual: Rgb, wanted: Rgb, tolerance: number, label: string): void {
  const worst = Math.max(...actual.map((v, i) => Math.abs(v - wanted[i])));
  expect(worst, `${label}: got rgb(${actual}), wanted rgb(${wanted})`).toBeLessThanOrEqual(tolerance);
}

/** H.264 at 4:2:0 moves a flat colour by a few levels; a wrong frame moves it by 100+. */
const FLAT = 14;

/** Which source frame each output time shows, by nearest background hue. */
function framesShown(v: VideoFrames): number[] {
  return v.frames.map((_, i) => {
    const c = cell(v, i, 0.5, 0.85);
    const d = HUES.map((h) => Math.max(...h.map((x, ch) => Math.abs(x - c[ch]))));
    const best = Math.min(...d);
    return best <= FLAT ? d.indexOf(best) : -1;
  });
}

const starts = (delays: number[]) => delays.map((_, i) => delays.slice(0, i).reduce((a, b) => a + b, 0));

test.describe("gif-to-mp4", () => {
  test("keeps every frame, in order, for exactly as long as the GIF showed it", async ({ page }) => {
    const { name, bytes, ffmpeg, offOrigin } = await toMp4(page, buildGif({ width: 192, height: 144 }));
    expect(name).toBe("animation.mp4");
    expect(videoTrack(parseIsoBmff(bytes)).sampleSizes.length).toBe(DELAYS.length + 1);

    // One sample per frame, plus the last frame's second half (see `videoSamples`).
    // 15 ms inside BOTH ends of every frame: this pins each boundary, so a
    // resampled or averaged timing fails even though the total would be right.
    const times = starts(DELAYS).flatMap((s, i) => [(s + 15) / 1000, (s + DELAYS[i] - 15) / 1000]);
    // `videoFramesInPage` clamps to 20 ms before the end.
    times[times.length - 1] = TOTAL_S - 0.03;
    const v = await videoFramesInPage(page, bytes, "video/mp4", times);

    expect({ width: v.width, height: v.height }).toEqual({ width: 192, height: 144 });
    expect(Math.abs(v.duration - TOTAL_S), `duration ${v.duration}, wanted ${TOTAL_S}`).toBeLessThan(0.02);
    expect(framesShown(v)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    DELAYS.forEach((_, i) => {
      const x = (blockX(192, i) + 16) / 192;
      expectNear(cell(v, i * 2, x, 0.375), BLOCK, 20, `frame ${i} block position`);
    });

    expect(ffmpeg, "FFmpeg must not load").toEqual([]);
    offOrigin.expectNoneCarries(["animation.gif", "animation.mp4"]);
  });

  test("a delay under 20 ms plays at 100 ms, as browsers show it", async ({ page }) => {
    const { bytes } = await toMp4(page, buildGif({ width: 64, height: 48, delays: [10, 0, 200] }));
    const v = await videoFramesInPage(page, bytes, "video/mp4", [0.05, 0.15, 0.3]);
    expect(Math.abs(v.duration - 0.4)).toBeLessThan(0.02);
    expect(framesShown(v)).toEqual([0, 1, 2]);
  });

  test("an odd-sized GIF gains one repeated edge pixel and is not stretched", async ({ page }) => {
    const W = 101;
    const H = 75;
    // A hard vertical edge at x=50, and a colour that reaches the right and bottom edges.
    const pixel = (x: number): Rgb => (x < 50 ? [30, 60, 160] : [210, 170, 30]);
    const { bytes } = await toMp4(page, buildGif({ width: W, height: H, delays: [100, 100], pixel }));
    // Read at 1:1, so a cell is a pixel.
    const v = await videoFramesInPage(page, bytes, "video/mp4", [0.05], { width: W + 1, height: H + 1 });
    expect({ width: v.width, height: v.height }).toEqual({ width: 102, height: 76 });
    const px = (x: number, y: number): Rgb => {
      const p = (y * v.grid.width + x) * 3;
      return v.frames[0].rgb.slice(p, p + 3) as Rgb;
    };
    expectNear(px(47, 30), [30, 60, 160], FLAT, "just left of the edge");
    expectNear(px(52, 30), [210, 170, 30], FLAT, "just right of the edge");
    // White background must not show as a seam in the padding.
    expectNear(px(101, 30), [210, 170, 30], FLAT, "padding column");
    expectNear(px(70, 75), [210, 170, 30], FLAT, "padding row");
    expectNear(px(101, 75), [210, 170, 30], FLAT, "padding corner");
  });

  test("transparent areas are white by default and take the chosen colour", async ({ page }) => {
    const pixel = (x: number): Rgb | null => (x < 48 ? [200, 40, 40] : null);
    const gif = buildGif({ width: 96, height: 72, delays: [100, 100], pixel });

    const white = await toMp4(page, gif);
    const a = await videoFramesInPage(page, white.bytes, "video/mp4", [0.05]);
    expectNear(cell(a, 0, 0.8, 0.5), [255, 255, 255], FLAT, "default background");
    expectNear(cell(a, 0, 0.2, 0.5), [200, 40, 40], FLAT, "opaque half");

    const green = await toMp4(page, gif, { background: "#208040" });
    const b = await videoFramesInPage(page, green.bytes, "video/mp4", [0.05]);
    expectNear(cell(b, 0, 0.8, 0.5), [32, 128, 64], FLAT, "chosen background");
    expectNear(cell(b, 0, 0.2, 0.5), [200, 40, 40], FLAT, "opaque half");
  });

  test("three loops play the whole animation three times", async ({ page }) => {
    const { bytes } = await toMp4(page, buildGif({ width: 192, height: 144 }), { loops: 3 });
    expect(videoTrack(parseIsoBmff(bytes)).sampleSizes.length).toBe((DELAYS.length + 1) * 3);
    const mids = starts(DELAYS).map((s, i) => (s + DELAYS[i] / 2) / 1000);
    const v = await videoFramesInPage(
      page,
      bytes,
      "video/mp4",
      [0, 1, 2].flatMap((loop) => mids.map((t) => loop * TOTAL_S + t)),
    );
    expect(Math.abs(v.duration - 3 * TOTAL_S)).toBeLessThan(0.02);
    expect(framesShown(v)).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1, 2, 3, 4]);
  });

  test("says so when the MP4 is larger than the GIF", async ({ page }) => {
    const gif = buildGif({ width: 32, height: 32, delays: [100, 100], pixel: () => [200, 40, 40] });
    const { bytes } = await toMp4(page, gif, { loops: 10 });
    expect(bytes.length).toBeGreaterThan(gif.buffer.length);
    await expect(page.getByText(/The MP4 is larger than your GIF/)).toBeVisible();
  });

  test("a single-frame GIF and a damaged file each get a clear message", async ({ page }) => {
    const refuse = async (fixture: FixtureFile, message: RegExp) => {
      await page.goto("/gif-to-mp4");
      await uploadFixture(page, fixture);
      await primaryAction(page, /^Convert to MP4$/).click();
      await expect(page.locator("[data-tool-surface]").getByText(message)).toBeVisible({ timeout: 30_000 });
      await expect(downloadAffordance(page)).toHaveCount(0);
    };
    await refuse(buildGif({ width: 64, height: 48, delays: [100] }), /only one frame.*Image Compressor/);
    await refuse(
      { name: "broken.gif", mimeType: "image/gif", buffer: Buffer.from("this is not a gif at all") },
      /could not be read as a GIF/,
    );
  });

  test("cancel stops the run and leaves the tool usable", async ({ page }) => {
    const delays = Array.from({ length: 150 }, () => 40);
    await page.goto("/gif-to-mp4");
    await uploadFixture(page, buildGif({ width: 800, height: 600, delays }));
    await primaryAction(page, /^Convert to MP4$/).click();
    await primaryAction(page, /^Cancel$/).click();
    await expect(primaryAction(page, /^Convert to MP4$/)).toBeVisible();
    await expect(downloadAffordance(page)).toHaveCount(0);
    await primaryAction(page, /^Convert to MP4$/).click();
    await expect(downloadAffordance(page)).toBeVisible({ timeout: 60_000 });
  });
});
