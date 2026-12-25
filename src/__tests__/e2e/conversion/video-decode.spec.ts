import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import {
  SAMPLES,
  sample,
  uploadFixture,
  primaryAction,
  downloadAffordance,
  captureDownload,
  parseIsoBmff,
  videoTrack,
  audioTracks,
  probeVideoInPage,
  toolError,
} from "./support";
import { compareVideoToSource, decodeGif, expectVideoMatches } from "./fidelity";

/**
 * EVERY FRAME, THE RIGHT WAY UP, WITH THE TAB IN THE BACKGROUND.
 *
 * Until 2026-12-24 the video tools played the clip in a hidden <video> and
 * took whatever pictures it presented. Five faults came with that, all
 * measured, all reported as a finished job:
 *
 *   · tab in the background: 54 of a clip's 180 frames were kept
 *   · a rotated clip (any phone's portrait video) came out sideways
 *   · the first frame was always lost, and 18 of 480 at 60 fps
 *   · a soundtrack the browser can't decode vanished without a word
 *   · every job took at least as long as the clip plays
 *
 * They now decode the file directly (`lib/tools/video-engine.ts`), and these
 * are the tests that fail on the old way.
 */

const FRAMES = 48; // sample-video.mp4: 48 pictures at 24 fps, exactly 2 s.

/** Offsets of each `type` box header, found by walking, not by searching bytes. */
function boxesOf(buf: Buffer, type: string, start = 0, end = buf.length): number[] {
  const found: number[] = [];
  for (let o = start; o + 8 <= end; ) {
    const size = buf.readUInt32BE(o);
    if (size < 8 || o + size > end) break;
    const name = buf.toString("latin1", o + 4, o + 8);
    if (name === type) found.push(o);
    if (["moov", "trak", "mdia"].includes(name)) found.push(...boxesOf(buf, type, o + 8, o + size));
    o += size;
  }
  return found;
}

/** The same clip carrying a phone's quarter-turn: only the `tkhd` matrix changes. */
function rotated(mp4: Buffer): Buffer {
  const out = Buffer.from(mp4);
  const video = boxesOf(out, "tkhd").find((o) => out.readUInt32BE(o + 8 + 76) > 0);
  if (video === undefined) throw new Error("no video tkhd in the fixture");
  [0, 65536, 0, -65536, 0, 0, 240 * 65536, 0, 0x40000000].forEach((v, i) =>
    out.writeInt32BE(v, video + 8 + 40 + i * 4),
  );
  return out;
}

/** The same 48 pictures at 60 fps: only the video track's clock changes. */
function at60fps(mp4: Buffer): Buffer {
  const out = Buffer.from(mp4);
  const video = boxesOf(out, "mdhd").find((o) => out.readUInt32BE(o + 8 + 12) === 57600);
  if (video === undefined) throw new Error("the fixture's video clock is no longer 57600");
  out.writeUInt32BE(144000, video + 8 + 12);
  return out;
}

/** What a hidden tab does to a <video>: no frame is ever presented. */
async function hidePresentation(page: Page) {
  await page.addInitScript(() => {
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
  });
}

const file = (name: string, buffer: Buffer) => ({ name, mimeType: "video/mp4", buffer });

async function run(page: Page, slug: string, input: ReturnType<typeof file>, action: RegExp, setup?: () => Promise<void>) {
  await page.goto(slug);
  await uploadFixture(page, input);
  await setup?.();
  const button = primaryAction(page, action);
  await expect(button).toBeEnabled({ timeout: 60_000 });
  await button.click();
  const dl = downloadAffordance(page);
  await expect(dl, `${slug} failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
  return captureDownload(page, dl);
}

const frameCount = (mp4: Buffer) => videoTrack(parseIsoBmff(mp4)).sampleSizes.length;

test("the patched inputs really are a portrait clip and a 60 fps clip", async ({ page }) => {
  // Falsification first: if the patches did nothing, the tests below prove nothing.
  await page.goto("/");
  const { buffer } = await SAMPLES.mp4();
  const turned = await probeVideoInPage(page, rotated(buffer), "video/mp4");
  expect({ width: turned.width, height: turned.height }).toEqual({ width: 240, height: 320 });
  expect(at60fps(buffer).equals(buffer)).toBe(false);
});

test("compress-video keeps every frame, the first one included", async ({ page }) => {
  const { buffer } = await SAMPLES.mp4();
  const { bytes } = await run(page, "/compress-video", file("clip.mp4", buffer), /^Compress$/);
  expect(frameCount(bytes)).toBe(FRAMES);
  const { matches } = await compareVideoToSource(
    page,
    { bytes: buffer, mime: "video/mp4" },
    { bytes, mime: "video/mp4" },
    { outTimes: [0, 1, 1.94], slackFrames: 0 },
  );
  expectVideoMatches(matches, { label: "first, middle and last frame" });
});

test("compress-video keeps every frame of a 60 fps clip", async ({ page }) => {
  const { buffer } = await SAMPLES.mp4();
  const { bytes } = await run(page, "/compress-video", file("fast.mp4", at60fps(buffer)), /^Compress$/);
  expect(frameCount(bytes)).toBe(FRAMES);
});

for (const [slug, action] of [
  ["/compress-video", /^Compress$/],
  ["/webm-to-mp4", /Convert to MP4/],
] as const) {
  test(`${slug} loses nothing while its tab is in the background`, async ({ page }) => {
    await hidePresentation(page);
    const source = slug === "/webm-to-mp4" ? await SAMPLES.webm() : await SAMPLES.mp4();
    const { bytes } = await run(page, slug, source, action);
    // sample-video.webm holds 46 pictures, counted from its packets.
    expect(frameCount(bytes)).toBe(slug === "/webm-to-mp4" ? 46 : FRAMES);
  });
}

test("video-to-gif animates the whole clip while its tab is in the background", async ({ page }) => {
  await hidePresentation(page);
  const { bytes } = await run(page, "/video-to-gif", await SAMPLES.mp4(), /Convert to GIF/);
  const gif = await decodeGif(bytes);
  const last = gif.frames[gif.frames.length - 1];
  expect(gif.frames.length).toBeGreaterThan(10);
  // Hundredths of a second are all a GIF can hold, and the total must not drift.
  expect(Math.abs(last.startMs + last.delayMs - 2000)).toBeLessThanOrEqual(100);
});

for (const [slug, action, exact] of [
  ["/compress-video", /^Compress$/, false],
  ["/video-trimmer", /^Trim$/, true],
] as const) {
  test(`${slug} keeps a portrait phone clip upright`, async ({ page }) => {
    const { buffer } = await SAMPLES.mp4();
    const source = rotated(buffer);
    const { bytes } = await run(page, slug, file("phone.mp4", source), action, async () => {
      if (!exact) return;
      await page
        .getByRole("group", { name: "Cut accuracy" })
        .getByRole("button", { name: "Exact frame", exact: true })
        .click();
    });
    const probe = await probeVideoInPage(page, bytes, "video/mp4");
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 240, height: 320 });
    const { matches } = await compareVideoToSource(
      page,
      { bytes: source, mime: "video/mp4" },
      { bytes, mime: "video/mp4" },
      { outTimes: [0.25, 1, 1.7] },
    );
    expectVideoMatches(matches, { label: `${slug} portrait` });
  });
}

test("a soundtrack the browser can't decode is announced, not dropped quietly", async ({ page }) => {
  const source = await sample("sample-video-ac3.mp4", "video/mp4");
  expect(audioTracks(parseIsoBmff(source.buffer)).map((t) => t.sampleEntry)).toEqual(["ac-3"]);
  const { bytes } = await run(page, "/compress-video", source, /^Compress$/);
  expect(frameCount(bytes)).toBe(FRAMES);
  expect(audioTracks(parseIsoBmff(bytes))).toHaveLength(0);
  await expect(page.locator("[data-tool-surface]").getByText(/no sound/i).first()).toBeVisible();
});
