import { test, expect } from "@playwright/test";
import { uploadFile, downloadButton, waitForDownload, downloadBytes } from "../helpers";
import { tinyPng, tinyJpg, tinyRectPng, twoColorPng } from "../fixtures";

test.describe("image utilities", () => {
  test("compress-image accepts multiple files and renders one download per file", async ({
    page,
  }) => {
    await page.goto("/compress-image");
    await uploadFile(page, [tinyPng(64), tinyJpg()]);
    await page.getByRole("button", { name: "Compress", exact: true }).click();

    // Multi-file output is bundled into one ZIP rather than firing N
    // downloads in a loop (which browsers throttled down to just the first).
    const zip = page.getByRole("button", { name: /Download all \(ZIP\)/i });
    await expect(zip).toBeVisible({ timeout: 20_000 });

    const { suggestedFilename, download } = await waitForDownload(page, zip);
    expect(suggestedFilename).toMatch(/\.zip$/i);
    const bytes = await downloadBytes(download);
    expect(bytes.subarray(0, 2).toString("ascii")).toBe("PK");
  });

  for (const { slug, target } of [
    { slug: "compress-image-to-100kb", target: "100" },
    { slug: "compress-image-to-200kb", target: "200" },
    { slug: "compress-image-to-1mb", target: "1024" },
  ]) {
    test(`${slug} loads in target-size mode with the right default`, async ({ page }) => {
      await page.goto(`/${slug}`);
      // Variant pages set defaultTargetSizeKb so the UI starts on "Target Size"
      // mode with the correct number pre-filled. After uploading we should be
      // able to compress and get a download.
      await uploadFile(page, tinyPng(64));

      // Target size input renders the configured default (100, 200, or 1024).
      const targetInput = page
        .locator('input[type="number"]')
        .filter({ hasNot: page.locator("[disabled]") })
        .first();
      await expect(targetInput).toHaveValue(target);

      await page.getByRole("button", { name: "Compress", exact: true }).click();
      const { suggestedFilename, download } = await waitForDownload(
        page,
        downloadButton(page),
      );
      expect(suggestedFilename).toMatch(/\.(jpe?g|png|webp)$/i);
      const bytes = await downloadBytes(download);
      expect(bytes.length).toBeGreaterThan(0);
    });
  }

  test("resize-image with a non-square source mirrors height when aspect is locked", async ({
    page,
  }) => {
    await page.goto("/resize-image");
    // 80x40 source — aspect 2:1. Halving width should drop height to 20.
    await uploadFile(page, tinyRectPng(80, 40));

    // Starts at the picture's own size, so Resize untouched changes nothing.
    const numbers = page.locator('input[type="number"]');
    await expect(numbers.first()).toHaveValue("80");
    await expect(numbers.nth(1)).toHaveValue("40");
    await numbers.first().fill("40");
    await expect(numbers.nth(1)).toHaveValue("20");

    await page.getByRole("button", { name: "Resize", exact: true }).click();
    const { suggestedFilename } = await waitForDownload(page, downloadButton(page));
    expect(suggestedFilename).toMatch(/\.(png|jpe?g|webp)$/i);
  });

  test("resize-image preset mode picks a fixed dimension preset", async ({ page }) => {
    await page.goto("/resize-image");
    await uploadFile(page, tinyRectPng(80, 40));

    await page.getByRole("button", { name: "Presets", exact: true }).click();
    await page.getByRole("button", { name: /Instagram Post/ }).click();
    await expect(page.locator('input[type="number"]').first()).toHaveValue("1080");
    // A square from a 2:1 picture: the page asks what to do with the rest.
    await expect(page.getByRole("button", { name: "Crop edges" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Stretch" })).toBeVisible();
  });

  test("image-to-base64 produces a data URI containing the file bytes", async ({ page }) => {
    await page.goto("/image-to-base64");
    await uploadFile(page, tinyPng(8));

    const output = page.locator("textarea[readonly]");
    await expect(output).toContainText("data:image/png;base64,");
    const value = await output.inputValue();
    const b64 = value.split(",")[1];
    const buf = Buffer.from(b64, "base64");
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });

  test("image-to-base64 raw mode strips the data URI prefix", async ({ page }) => {
    await page.goto("/image-to-base64");
    await uploadFile(page, tinyPng(8));
    await page.getByRole("button", { name: "Raw Base64" }).click();

    const output = page.locator("textarea[readonly]");
    const value = await output.inputValue();
    expect(value).not.toContain("data:");
    // Round-trip: the raw base64 must decode back to the PNG signature.
    const buf = Buffer.from(value, "base64");
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });

  test("crop-image: cropper renders, aspect presets are tappable, and crop yields a download", async ({
    page,
  }) => {
    await page.goto("/crop-image");
    await uploadFile(page, tinyRectPng(120, 80));

    // Cropper.js needs the image to load before it draws controls. The aspect
    // preset row is rendered alongside; wait on its first preset.
    const oneToOne = page.getByRole("button", { name: "1:1", exact: true });
    await expect(oneToOne).toBeVisible({ timeout: 10_000 });
    await oneToOne.click();

    await page.getByRole("button", { name: "Crop", exact: true }).click();
    const { suggestedFilename, download } = await waitForDownload(
      page,
      downloadButton(page),
      20_000,
    );
    // PNG is what image-crop.ts writes when nothing is picked — this tool was
    // PNG-only before the shared format picker landed and the default did not
    // move with it.
    expect(suggestedFilename).toMatch(/\.png$/i);
    const bytes = await downloadBytes(download);
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });

  /*
    The other two arms the picker added. Each runs on its own navigation
    because picking a format is only possible before a crop: the controls give
    way to the download once a result exists.

    This project is Chromium-only (playwright.config.ts), so both encoders are
    genuinely available here and the assertion can be a plain magic-byte check.
    The WebKit-safe version of the WebP arm lives in the conversion suite,
    which is the one that runs in Safari.
  */
  for (const arm of [
    { chip: "JPG", ext: /\.jpe?g$/i, magic: "ffd8ff" },
    { chip: "WEBP", ext: /\.webp$/i, magic: "52494646" /* "RIFF" */ },
  ]) {
    test(`crop-image: picking ${arm.chip} writes ${arm.chip} bytes under a matching name`, async ({
      page,
    }) => {
      await page.goto("/crop-image");
      await uploadFile(page, tinyRectPng(120, 80));

      const chip = page.getByRole("button", { name: arm.chip, exact: true });
      await expect(chip).toBeVisible({ timeout: 10_000 });
      await chip.click();

      await page.getByRole("button", { name: "Crop", exact: true }).click();
      const { suggestedFilename, download } = await waitForDownload(
        page,
        downloadButton(page),
        20_000,
      );
      expect(suggestedFilename).toMatch(arm.ext);

      // The name and the bytes are checked separately on purpose: canvas
      // encoders substitute PNG for a type they cannot produce, so a matching
      // extension alone proves nothing about what was actually saved.
      const bytes = await downloadBytes(download);
      expect(bytes.subarray(0, arm.magic.length / 2).toString("hex")).toBe(arm.magic);
      if (arm.chip === "WEBP") expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
    });
  }

  test("exif-viewer: reports 'no metadata' for a synthetic PNG with no tags", async ({
    page,
  }) => {
    await page.goto("/exif-viewer");
    await uploadFile(page, tinyPng(16));
    // The synthetic PNG has no EXIF/IPTC/XMP — UI shows the empty state.
    await expect(
      page.getByText(/No metadata found in this image/i),
    ).toBeVisible({ timeout: 10_000 });
    // The header states the field count alongside the empty state.
    await expect(page.getByText(/0 METADATA FIELDS/i)).toBeVisible();
  });

  test("png-to-ico: produces a valid ICO download", async ({ page }) => {
    await page.goto("/png-to-ico");
    await uploadFile(page, tinyPng(64));
    await page.getByRole("button", { name: "Convert to ICO", exact: true }).click();

    const { suggestedFilename, download } = await waitForDownload(
      page,
      downloadButton(page),
      20_000,
    );
    expect(suggestedFilename).toMatch(/\.ico$/i);
    const bytes = await downloadBytes(download);
    // ICO header: reserved (2 bytes) = 0, type (2 bytes) = 1 (icon).
    expect(bytes.readUInt16LE(0)).toBe(0);
    expect(bytes.readUInt16LE(2)).toBe(1);
    // Should encode the three configured sizes (16/32/48).
    expect(bytes.readUInt16LE(4)).toBe(3);
  });

  test("favicon-generator: renders the HTML snippet and downloads a zip bundle", async ({
    page,
  }) => {
    await page.goto("/favicon-generator");
    await uploadFile(page, tinyPng(128));

    // The primary names the work with its real count, as the doc's PRIMARY
    // labels do ("Generate 7 assets").
    await page
      .getByRole("button", { name: /^Generate \d+ assets$/ })
      .click();

    // The HTML snippet block is rendered into a <pre>; assert the canonical
    // <link> tags appear so we know the snippet generator produced text.
    await expect(page.locator("pre")).toContainText("apple-touch-icon", {
      timeout: 20_000,
    });
    await expect(page.locator("pre")).toContainText('rel="icon"');

    const { suggestedFilename, download } = await waitForDownload(
      page,
      downloadButton(page),
      20_000,
    );
    expect(suggestedFilename).toBe("favicons.zip");
    const bytes = await downloadBytes(download);
    // Zip files begin with the local-file-header magic "PK\x03\x04".
    expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");

    /*
      Every file the snippet links must actually be in the archive. The
      manifest was the one that wasn't: the snippet has always carried
      `<link rel="manifest" href="/site.webmanifest">` while the ZIP shipped
      only icons, so following the instructions gave a 404. Zip stores entry
      names uncompressed in each local header, so a plain search is enough.
    */
    const names = bytes.toString("latin1");
    for (const linked of [
      "favicon.ico",
      "favicon-32x32.png",
      "favicon-16x16.png",
      "apple-touch-icon.png",
      "site.webmanifest",
    ]) {
      expect(names).toContain(linked);
    }
  });

  test("image-color-palette: extracts at least one swatch from a two-tone PNG", async ({
    page,
  }) => {
    await page.goto("/image-color-palette");
    // Processing kicks off as soon as the file lands; no Convert button.
    await uploadFile(page, twoColorPng(64, 64));

    // Swatches are buttons labelled with the hex code plus a share
    // percentage — the old "rgb(...)" subtitle is gone.
    const swatches = page.locator("button").filter({ hasText: /^#[0-9a-f]{6}/i });
    await expect(swatches.first()).toBeVisible({ timeout: 15_000 });
    expect(await swatches.count()).toBeGreaterThanOrEqual(1);
  });
});
