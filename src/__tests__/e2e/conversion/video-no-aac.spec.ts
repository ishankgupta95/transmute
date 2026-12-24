import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from "mediabunny";
import { convert, SAMPLES } from "./support";
import { audioTonesInPage, DYAD, expectDyad, expectTones } from "./fidelity";

/**
 * The video tools in a browser that cannot write AAC, which is what Chromium on
 * Linux is. They used to refuse every clip with sound there.
 *
 * AAC is switched off inside the worker, where the encoding happens, so this
 * runs the same on a machine that has the encoder.
 */

const NOTE = /The sound was saved as Opus/;

async function withoutAac(page: Page): Promise<{ asked: () => number }> {
  let served = 0;
  await page.route("**/workers/video.worker.js", async (route) => {
    const response = await route.fetch();
    served++;
    await route.fulfill({
      response,
      body: `{ const ask = AudioEncoder.isConfigSupported.bind(AudioEncoder);
        AudioEncoder.isConfigSupported = async (config) =>
          config.codec.startsWith("mp4a") ? { supported: false, config } : ask(config); }
        ${await response.text()}`,
    });
  });
  return { asked: () => served };
}

async function sound(bytes: Buffer) {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new Error("no soundtrack");
  const packets: { at: number; data: Buffer }[] = [];
  for await (const p of new EncodedPacketSink(track).packets()) {
    packets.push({ at: p.timestamp, data: Buffer.from(p.data) });
  }
  return { codec: await track.getCodec(), packets };
}

test("AAC that does not have to change is copied, packet for packet", async ({ page }) => {
  const worker = await withoutAac(page);
  const source = await SAMPLES.mp4();
  const { bytes } = await convert(page, { slug: "crop-video", input: source, action: /^Crop video/ });
  expect(worker.asked(), "the page used the worker with AAC switched off").toBeGreaterThan(0);

  const [before, after] = [await sound(source.buffer), await sound(bytes)];
  expect(after.codec).toBe("aac");
  const kept = before.packets.filter((p) => p.at >= -1e-4);
  expect(kept.length).toBeGreaterThan(80);
  expect(after.packets.length).toBe(kept.length);
  after.packets.forEach((p, i) => {
    expect(p.data.equals(kept[i].data), `packet ${i}`).toBe(true);
    expect(Math.abs(p.at - kept[i].at), `packet ${i} moved`).toBeLessThan(0.001);
  });
  await expectDyad(page, bytes, { label: "copied sound" });
  await expect(page.getByText(NOTE)).toHaveCount(0);
});

test("sound that has to change is written as Opus, and the page says so", async ({ page }) => {
  await withoutAac(page);
  const { bytes } = await convert(page, {
    slug: "video-speed-changer",
    input: await SAMPLES.mp4(),
    action: /^Change speed/,
    setup: (p) => p.getByRole("group", { name: "Speed", exact: true }).getByRole("button", { name: "2×", exact: true }).click(),
  });
  expect((await sound(bytes)).codec).toBe("opus");
  const tones = await audioTonesInPage(page, bytes, [DYAD.left, DYAD.right], { from: 0.3, to: 0.7 });
  expectTones(tones, [DYAD.left, DYAD.right], { minPurity: 0.75, label: "Opus at 2×" });
  await expect(page.getByText(NOTE)).toBeVisible();
});

test("a WebM's sound is written as Opus", async ({ page }) => {
  await withoutAac(page);
  const { bytes } = await convert(page, { slug: "webm-to-mp4", input: await SAMPLES.webm(), action: /Convert to MP4/ });
  expect((await sound(bytes)).codec).toBe("opus");
  await expect(page.getByText(NOTE)).toBeVisible();
});
