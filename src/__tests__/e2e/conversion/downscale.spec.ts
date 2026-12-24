import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import JSZip from "jszip";
import { captureDownload, downloadAffordance, primaryAction, toolError, uploadFixture } from "./support";

/**
 * Shrinking a picture has to average the pixels it drops. The canvas default
 * skips them instead, so fine detail comes out as jagged bands. Stripes too
 * fine to survive the shrink show it best: averaged they are an even grey,
 * skipped they stay black and white.
 */
async function stripes(page: Page, size: number, type = "image/png"): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ size, type }) => {
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = "#000";
      for (let x = 0; x < size; x += 4) ctx.fillRect(x, 0, 2, size);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type })).arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      return btoa(text);
    },
    { size, type },
  );
  return Buffer.from(b64, "base64");
}

/** How far the picture strays from even grey: 0 is averaged, 127 is untouched stripes. */
function contrast(page: Page, bytes: Buffer): Promise<{ width: number; contrast: number }> {
  return page.evaluate(async (b64) => {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([raw]));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += Math.abs(data[i] - 127.5);
    return { width: bitmap.width, contrast: sum / (data.length / 4) };
  }, bytes.toString("base64"));
}

test("the measure tells averaged stripes from skipped ones", async ({ page }) => {
  await page.goto("/favicon-generator");
  expect((await contrast(page, await stripes(page, 400))).contrast).toBeGreaterThan(120);
});

test("favicon-generator averages fine detail", async ({ page }) => {
  await page.goto("/favicon-generator");
  await uploadFixture(page, { name: "s.png", mimeType: "image/png", buffer: await stripes(page, 2048) });
  await primaryAction(page, /^Generate/).click();
  const dl = downloadAffordance(page);
  await expect(dl, `failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
  const zip = await JSZip.loadAsync((await captureDownload(page, dl)).bytes);
  for (const size of [16, 32, 48, 180, 192, 512]) {
    const name = Object.keys(zip.files).find((n) => n.includes(size === 180 ? "apple" : `${size}x`))!;
    const got = await contrast(page, await zip.file(name)!.async("nodebuffer"));
    expect(got.width).toBe(size);
    expect(got.contrast, `${name} is banded`).toBeLessThan(20);
  }
});

test("social-media-image-resizer averages fine detail", async ({ page }) => {
  await page.goto("/social-media-image-resizer");
  await uploadFixture(page, { name: "s.png", mimeType: "image/png", buffer: await stripes(page, 4320) });
  await primaryAction(page, /^Resize$/).click();
  const dl = page.getByRole("button", { name: /^Download \d+ sizes/ });
  await expect(dl, `failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
  const zip = await JSZip.loadAsync((await captureDownload(page, dl)).bytes);
  const name = Object.keys(zip.files).find((n) => n.includes("square-1080"))!;
  expect((await contrast(page, await zip.file(name)!.async("nodebuffer"))).contrast).toBeLessThan(20);
});
