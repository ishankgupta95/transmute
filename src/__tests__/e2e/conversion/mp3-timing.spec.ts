import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { captureDownload, downloadAffordance, primaryAction, toolError, uploadFixture } from "./support";

/**
 * An MP3 must start when its source starts and end when it ends. The encoder
 * adds silence at both ends, and players skip it only if the file says how much
 * there is (mp3-info-tag.ts). Before that, every MP3 began 25–50 ms late.
 */
function burstWav(rate: number, seconds: number): Buffer {
  const n = Math.round(rate * seconds);
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + n * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(n * 2, 40);
  // Silent until half a second in.
  for (let i = Math.round(rate / 2); i < n; i++) {
    wav.writeInt16LE(Math.round(16000 * Math.sin((i / rate) * 440 * 2 * Math.PI)), 44 + i * 2);
  }
  return wav;
}

for (const rate of [44100, 22050]) {
  test(`wav-to-mp3 keeps the timing of a ${rate} Hz recording`, async ({ page }) => {
    const seconds = 1.7;
    await page.goto("/wav-to-mp3");
    await uploadFixture(page, { name: "burst.wav", mimeType: "audio/wav", buffer: burstWav(rate, seconds) });
    await primaryAction(page, /^Convert/).click();
    const dl = downloadAffordance(page);
    await expect(dl, `convert failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, dl);
    const got = await page.evaluate(async (b64) => {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(raw.buffer);
      const data = audio.getChannelData(0);
      return { duration: audio.duration, start: data.findIndex((v) => Math.abs(v) > 0.1) / 48000 };
    }, bytes.toString("base64"));
    expect(Math.abs(got.duration - seconds), `lasts ${got.duration}s`).toBeLessThan(0.005);
    expect(Math.abs(got.start - 0.5), `sound starts at ${got.start}s`).toBeLessThan(0.008);
  });
}
