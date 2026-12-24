import { test, expect } from "@playwright/test";
import {
  SAMPLES,
  uploadFixture,
  primaryAction,
  downloadAffordance,
  captureDownload,
  probeImageInPage,
  sample,
  toolError,
} from "./support";
import { assertJpeg, assertPng, assertWebp, hasExifSegment } from "./validators";
import { IMAGE_MAE, compareImages, expectSameImage, regionMeanInPage } from "./fidelity";

/** The fixture as a comparison source. */
async function photo() {
  const jpg = await SAMPLES.jpg();
  return { file: jpg, ref: { bytes: jpg.buffer, mime: jpg.mimeType } };
}

/**
 * Cropper.js opens on `autoCropArea: 0.8`, centred. Derived from the output's
 * own size so the check is about WHERE the crop came from, not its exact size.
 */
function centredCrop(out: { width: number; height: number }) {
  return { x: (800 - out.width) / 2, y: (600 - out.height) / 2, width: out.width, height: out.height };
}

/**
 * Image pipelines run on canvas + pica, neither of which exists in jsdom, so
 * the unit suite never exercises them. These drive the real 800x600 JPEG
 * fixture and decode whatever comes back out.
 */

test.describe("image conversions — real output", () => {
  test("resize-image shrinks an over-large result whole instead of squashing it", async ({ page }) => {
    // 5000 × 500 at 200% asks for 10000 × 1000. The longest edge a canvas is
    // given is 8192, and clamping each side on its own made 8192 × 1000.
    await page.goto("/resize-image");
    const png = Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 5000;
        c.height = 500;
        const ctx = c.getContext("2d")!;
        for (let i = 0; i < 20; i++) {
          ctx.fillStyle = `hsl(${i * 47} 70% ${30 + (i % 5) * 10}%)`;
          ctx.fillRect(i * 250, 0, 250, 250 + (i % 3) * 80);
        }
        return c.toDataURL("image/png").split(",")[1];
      }),
      "base64",
    );
    await uploadFixture(page, { name: "wide.png", mimeType: "image/png", buffer: png });
    const surface = page.locator("[data-tool-surface]");
    await surface.getByRole("button", { name: "Percent", exact: true }).click();
    await surface.getByRole("button", { name: "200%", exact: true }).click();
    // The page must promise the size it will really write.
    await expect(surface.getByText("8192×819", { exact: true }).or(surface.getByText("8192 × 819", { exact: true })).first()).toBeVisible();
    await primaryAction(page, /^Resize$/).click();
    const dl = downloadAffordance(page);
    await expect(dl, `resize failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    await expect(surface.getByRole("status").filter({ hasText: "Scaled to 8192 × 819" })).toBeVisible();
    const { name, bytes } = await captureDownload(page, dl);
    expect(name).toBe("wide-8192x819.png");
    expect({ w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) }).toEqual({ w: 8192, h: 819 });
    expectSameImage(
      await compareImages(page, { bytes: png, mime: "image/png" }, { bytes, mime: "image/png" }),
      { label: "over-large resize" },
    );
  });

  test("resize-image produces an image at the requested width", async ({ page }) => {
    const { file, ref } = await photo();
    await page.goto("/resize-image");
    await uploadFixture(page, file);

    // Width is the first number input in DIMENSIONS; aspect lock is on by
    // default, so height should follow from the 4:3 source.
    const width = page.locator('input[type="number"]').first();
    await expect(width).toBeVisible();
    await width.fill("400");
    await width.blur();

    await primaryAction(page, /^Resize$/).click();

    const dl = downloadAffordance(page);
    await expect(dl, `resize failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, dl);

    assertJpeg(bytes);
    const dims = await probeImageInPage(page, bytes, "image/jpeg");
    expect(dims.width).toBe(400);
    expect(dims.height).toBe(300); // 800x600 locked to 400 wide
    // The right picture, the right way up, without a colour cast.
    expectSameImage(await compareImages(page, ref, { bytes, mime: "image/jpeg" }), { label: "resize-image" });
  });

  for (const fit of ["Crop edges", "Stretch"] as const) {
    test(`resize-image to another shape: ${fit}`, async ({ page }) => {
      const { file, ref } = await photo();
      await page.goto("/resize-image");
      await uploadFixture(page, file);
      const surface = page.locator("[data-tool-surface]");
      await surface.getByRole("button", { name: "Presets", exact: true }).click();
      await surface.getByRole("button", { name: /Passport Photo/ }).click();
      await surface.getByRole("button", { name: fit, exact: true }).click();
      await primaryAction(page, /^Resize$/).click();
      const dl = downloadAffordance(page);
      await expect(dl, `resize failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
      const { bytes } = await captureDownload(page, dl);
      expect(await probeImageInPage(page, bytes, "image/jpeg")).toEqual({ width: 600, height: 600 });
      // 800 × 600 to a square: the middle 600 × 600, or all of it squeezed.
      const crop = fit === "Crop edges" ? { crop: { x: 100, y: 0, width: 600, height: 600 } } : {};
      expectSameImage(await compareImages(page, ref, { bytes, mime: "image/jpeg" }, crop), { label: fit });
    });
  }

  test("compress-image returns a smaller, still-decodable image", async ({ page }) => {
    const jpg = await SAMPLES.jpg();
    await page.goto("/compress-image");
    await uploadFixture(page, jpg);

    await primaryAction(page, /^Compress$/).click();

    const dl = downloadAffordance(page);
    await expect(dl, `compress failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, dl);

    assertJpeg(bytes);
    // ≤, not <: when re-encoding would GROW the file (Safari's encoder does
    // this to already-optimised JPEGs) the tool now returns the original —
    // never-bigger is the invariant, shrinking is the usual outcome.
    expect(bytes.length, "compression must never grow the file")
      .toBeLessThanOrEqual(jpg.buffer.length);
    // Dimensions must survive compression — only quality should change.
    const dims = await probeImageInPage(page, bytes, "image/jpeg");
    expect(dims).toEqual({ width: 800, height: 600 });
    expectSameImage(
      await compareImages(page, { bytes: jpg.buffer, mime: jpg.mimeType }, { bytes, mime: "image/jpeg" }),
      { label: "compress-image" },
    );
  });

  test("compress-image in target-size mode actually shrinks the file", async ({ page }) => {
    /*
      The test above pins the never-grow invariant with `<=`, which a
      compressor that did nothing at all would also satisfy — verified by
      mutation: forcing the worker's compress path to always return the
      original left that assertion green. This one drives target-size mode at a
      target well under the source and requires a STRICTLY smaller result, so
      "compression happened" is asserted somewhere.
    */
    const jpg = await SAMPLES.jpg();
    await page.goto("/compress-image");
    await uploadFixture(page, jpg);

    await page.getByRole("button", { name: "Target size", exact: true }).click();
    const target = page.getByLabel("Target file size in KB");
    await target.fill("20");
    await target.blur();

    await primaryAction(page, /^Compress$/).click();

    const dl = downloadAffordance(page);
    await expect(dl, `compress failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, dl);

    assertJpeg(bytes);
    expect(
      bytes.length,
      "target-size compression must produce a strictly smaller file",
    ).toBeLessThan(jpg.buffer.length);
    // Only quality should change — the binary search must not resize.
    const dims = await probeImageInPage(page, bytes, "image/jpeg");
    expect(dims).toEqual({ width: 800, height: 600 });
    // A 20 KB target is a hard squeeze, so the looser ceiling — but still the
    // same picture, and still no colour cast.
    expectSameImage(
      await compareImages(page, { bytes: jpg.buffer, mime: jpg.mimeType }, { bytes, mime: "image/jpeg" }),
      { maxMae: IMAGE_MAE.heavy, label: "compress-image to 20 KB" },
    );
  });

  test("compress-image reaches a tiny KB target by scaling down", async ({ page }) => {
    /*
      The dimension-stepping half of the target-size engine. A large
      per-pixel-noise JPEG cannot reach 20 KB at ANY quality while it stays
      at source dimensions (JPEG overhead scales with pixel count — 12 MP at
      20 KB would be ~0.002 bytes/px, below even an all-flat encode), so a
      green run proves the engine genuinely stepped the dimensions down, told
      the user, and still delivered a decodable JPEG under the ceiling.

      The fixture is synthesised in-page (batch.spec.ts pattern): a canvas
      this size is cheap to build in the browser and would be megabytes to
      check in.
    */
    const SRC_W = 4000;
    const SRC_H = 3000;
    await page.goto("/compress-image");
    await page.locator('input[type="file"]').first().waitFor({ state: "attached" });
    await page.evaluate(
      async ({ w, h }: { w: number; h: number }) => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        const img = ctx.createImageData(w, h);
        const d = img.data;
        // Per-pixel random RGB: incompressible detail at every quality, so
        // only a downscale can reach a tiny byte target.
        for (let i = 0; i < d.length; i += 4) {
          d[i] = (Math.random() * 256) | 0;
          d[i + 1] = (Math.random() * 256) | 0;
          d[i + 2] = (Math.random() * 256) | 0;
          d[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.95));
        const file = new File([blob!], "noise.jpg", { type: "image/jpeg" });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { w: SRC_W, h: SRC_H },
    );

    await page.getByRole("button", { name: "Target size", exact: true }).click();
    const target = page.getByLabel("Target file size in KB");
    await target.fill("20");
    await target.blur();

    await primaryAction(page, /^Compress$/).click();

    // Stepping re-runs the quality search per size level over a 12 MP source,
    // so this legitimately takes longer than the plain compress cases.
    const dl = downloadAffordance(page);
    await expect(dl, `compress failed: ${await toolError(page)}`).toBeVisible({ timeout: 120_000 });

    // The engine must SAY it changed the picture, in the exact shared wording.
    await expect(page.getByText(/Scaled to \d+×\d+ to reach the target size\./)).toBeVisible();

    const { bytes } = await captureDownload(page, dl);
    assertJpeg(bytes);
    expect(bytes.length, "output must be at or under the 20 KB target").toBeLessThanOrEqual(
      20 * 1024,
    );
    const dims = await probeImageInPage(page, bytes, "image/jpeg");
    expect(dims.width, "stepping must have reduced the width").toBeLessThan(SRC_W);
    expect(dims.height, "stepping must have reduced the height").toBeLessThan(SRC_H);
    // Sanity: still a real picture, not a floor-sized thumbnail of nothing.
    expect(dims.width).toBeGreaterThanOrEqual(64);
  });

  test("crop-image emits a genuinely cropped image", async ({ page }) => {
    const { file, ref } = await photo();
    await page.goto("/crop-image");
    await uploadFixture(page, file);

    await primaryAction(page, /^Crop$/).click();

    const dl = downloadAffordance(page);
    await expect(dl, `crop failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { name, bytes } = await captureDownload(page, dl);

    // Nothing is picked here, so this is the default arm: lossless PNG
    // regardless of input type. crop-image was PNG-only until the shared
    // format picker landed and the default did not move with it — pinned by
    // src/__tests__/unit/lib/image-crop.test.ts. The picked arms are the two
    // tests below.
    expect(name).toMatch(/\.png$/);
    const png = assertPng(bytes);
    const dims = await probeImageInPage(page, bytes, "image/png");
    expect(dims).toEqual({ width: png.width, height: png.height });
    // Cropper's default box is inset, so output must not exceed the source.
    expect(dims.width).toBeGreaterThan(0);
    expect(dims.width).toBeLessThanOrEqual(800);
    expect(dims.height).toBeGreaterThan(0);
    expect(dims.height).toBeLessThanOrEqual(600);
    // The pixels are the centre of the photo, not its corner or a stretch of
    // the whole thing squeezed into the crop box.
    expectSameImage(
      await compareImages(page, ref, { bytes, mime: "image/png" }, { crop: centredCrop(dims) }),
      { label: "crop-image (PNG)" },
    );
  });

  test("crop-image encodes JPG when JPG is picked, and the browser can decode it", async ({
    page,
  }) => {
    const { file, ref } = await photo();
    await page.goto("/crop-image");
    await uploadFixture(page, file);

    // The format chips only exist before a crop — the rail gives way to the
    // download once a result lands — so the pick happens first.
    await page.getByRole("button", { name: "JPG", exact: true }).click();
    await primaryAction(page, /^Crop$/).click();

    const dl = downloadAffordance(page);
    await expect(dl, `JPG crop failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { name, bytes } = await captureDownload(page, dl);

    expect(name).toMatch(/\.jpg$/);
    assertJpeg(bytes);
    // Decoding it in the page proves the opaque-fill path produced a real
    // picture and not a canvas the encoder choked on.
    const dims = await probeImageInPage(page, bytes, "image/jpeg");
    expect(dims.width).toBeGreaterThan(0);
    expect(dims.width).toBeLessThanOrEqual(800);
    expectSameImage(
      await compareImages(page, ref, { bytes, mime: "image/jpeg" }, { crop: centredCrop(dims) }),
      { label: "crop-image (JPG)" },
    );
  });

  test("crop-image cuts a turned picture where the frame showed it", async ({ page }) => {
    const { file, ref } = await photo();
    await page.goto("/crop-image");
    await uploadFixture(page, file);
    await expect(page.getByLabel("Crop width in image pixels")).toBeEnabled({ timeout: 60_000 });
    await page.getByLabel("Rotation").fill("90");
    const read = async (name: string) =>
      Number(await page.getByLabel(`Crop ${name} in image pixels`).inputValue());
    const [x, y, width, height] = [await read("x"), await read("y"), await read("width"), await read("height")];
    await primaryAction(page, /^Crop$/).click();

    const { bytes } = await captureDownload(page, downloadAffordance(page));
    expect(await probeImageInPage(page, bytes, "image/png")).toEqual({ width, height });
    // The frame is measured in the turned picture. Turn it back to find it in the photo.
    const crop = { x: y, y: 600 - x - width, width: height, height: width };
    expectSameImage(
      await compareImages(page, ref, { bytes, mime: "image/png" }, { crop, transform: "rot90" }),
      { label: "crop-image at 90°" },
    );
  });

  test("crop-image cuts a sideways phone photo the way up it is shown", async ({ page }) => {
    const portrait = await sample("sample-photo-portrait.jpg", "image/jpeg");
    await page.goto("/crop-image");
    await uploadFixture(page, portrait);
    await primaryAction(page, /^Crop$/).click();

    const { bytes } = await captureDownload(page, downloadAffordance(page));
    const dims = await probeImageInPage(page, bytes, "image/png");
    // Stored 800 × 600 with an EXIF turn; shown, and cropped, 600 × 800.
    const crop = { ...dims, x: (600 - dims.width) / 2, y: (800 - dims.height) / 2 };
    const ref = { bytes: portrait.buffer, mime: portrait.mimeType };
    expectSameImage(await compareImages(page, ref, { bytes, mime: "image/png" }, { crop }), {
      label: "crop-image (EXIF portrait)",
    });
  });

  test("crop-image fills what a turned picture leaves bare with white, and says so", async ({
    page,
  }) => {
    await page.goto("/crop-image");
    await uploadFixture(page, (await photo()).file);
    const field = (name: string) => page.getByLabel(`Crop ${name} in image pixels`);
    await expect(field("width")).toBeEnabled({ timeout: 60_000 });
    await page.getByLabel("Rotation").fill("45");
    // The top-left corner of a picture turned 45° has no picture in it.
    for (const [name, value] of [["width", "200"], ["height", "200"], ["x", "0"], ["y", "0"]]) {
      await field(name).fill(value);
    }
    await page.getByRole("button", { name: "JPG", exact: true }).click();
    await primaryAction(page, /^Crop$/).click();

    const { bytes } = await captureDownload(page, downloadAffordance(page));
    await expect(page.getByText(/Transparent areas were filled with white/)).toBeVisible();
    // Read as stored: the helper lays images over white, which a JPEG cannot show through.
    const corner = await regionMeanInPage(page, { bytes, mime: "image/jpeg" }, { x0: 0, x1: 0.3, y0: 0, y1: 0.3 });
    for (const channel of [corner.r, corner.g, corner.b]) expect(channel).toBeGreaterThan(250);
  });

  test("crop-image never saves PNG bytes under a .webp name", async ({ page }) => {
    await page.goto("/crop-image");
    await uploadFixture(page, await SAMPLES.jpg());

    await page.getByRole("button", { name: "WEBP", exact: true }).click();
    await primaryAction(page, /^Crop$/).click();

    /*
      Two correct outcomes, and this spec runs in a browser for each: a real
      RIFF/WEBP container, or the named refusal. `canvas.toBlob` substitutes
      PNG for a type it cannot encode (image-convert.ts:5-9), which is why
      the worker checks the type it got rather than trusting the request — the
      third outcome, PNG bytes saved as `.webp`, is what this test forbids.
    */
    const dl = downloadAffordance(page);
    const refusal = page.locator('[role="alert"]').filter({ hasText: /cannot write WEBP/i });
    await expect(dl.or(refusal).first()).toBeVisible({ timeout: 60_000 });

    if ((await refusal.count()) > 0) {
      expect(await dl.count(), "a refused encode must offer nothing to download").toBe(0);
      return;
    }

    const { name, bytes } = await captureDownload(page, dl);
    expect(name).toMatch(/\.webp$/);
    assertWebp(bytes);
  });

  test("exif-viewer reads GPS and strips it on demand", async ({ page }) => {
    const jpg = await SAMPLES.jpg();
    await page.goto("/exif-viewer");
    await uploadFixture(page, jpg);

    // The fixture carries Make/Model, capture settings and GPS.
    await expect(page.getByText("Transmute", { exact: false }).first())
      .toBeVisible({ timeout: 30_000 });
    // Scoped to the tool surface: the page's FAQ copy repeats the phrase.
    await expect(
      page.locator("[data-tool-surface]").getByText(/Contains location data/i),
    ).toBeVisible();

    expect(hasExifSegment(jpg.buffer), "fixture must start with EXIF").toBe(true);

    await primaryAction(page, /Remove EXIF/i).click();

    const dl = downloadAffordance(page);
    await expect(dl, `strip failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, dl);

    assertJpeg(bytes);
    expect(hasExifSegment(bytes), "stripped output must not carry an Exif APP1 segment")
      .toBe(false);
    // Stripping metadata must not damage the image itself.
    const dims = await probeImageInPage(page, bytes, "image/jpeg");
    expect(dims).toEqual({ width: 800, height: 600 });
  });
});
