import path from "node:path";
import { test, expect } from "@playwright/test";
import { primaryAction } from "./support";

/**
 * Layout a phone user depends on, checked at phone size. Each of these has been
 * broken while every conversion still passed: the waveform was drawn 0 px high,
 * the queue dropped its file names, and the only button sat below a screen of
 * settings.
 */
const FIXTURES = path.join(process.cwd(), "src/__tests__/fixtures/samples");
const fixture = (name: string) => path.join(FIXTURES, name);

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

for (const slug of ["mp3-to-wav", "audio-trimmer", "normalize-audio"]) {
  test(`${slug}: the waveform is visible`, async ({ page }) => {
    await page.goto(`/${slug}`);
    await page.locator("input[type=file]").first().setInputFiles(fixture("sample-audio.mp3"));
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const heights = [...document.querySelectorAll("[data-tool-surface] [data-waveform] > *")].map(
              (bar) => bar.getBoundingClientRect().height,
            );
            return heights.length > 20 ? Math.max(...heights) : 0;
          }),
        { timeout: 20_000 },
      )
      .toBeGreaterThan(40);
  });
}

test("the batch queue shows each file's name, with room to read it", async ({ page }) => {
  await page.goto("/png-to-jpg");
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles([fixture("sample-qr.png"), fixture("sample-qr.png")]);
  const name = page.locator("[data-tool-surface]").getByText("sample-qr.png");
  await expect(name).toHaveCount(2);
  for (const row of await name.all()) {
    const clipped = await row.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(clipped, "the file name is cut off").toBe(false);
  }
});

test("the main button is on screen while the settings are, however long they run", async ({ page }) => {
  await page.goto("/protect-pdf");
  await page.locator("input[type=file]").first().setInputFiles(fixture("sample-doc.pdf"));
  const run = primaryAction(page, /protect/i);
  await expect(run).toBeAttached();
  await page.locator("[data-tool-surface] input[type=password]").first().scrollIntoViewIfNeeded();
  await expect(run).toBeInViewport();
});
