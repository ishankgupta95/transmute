import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { captureDownload, primaryAction, probeImageInPage, sample } from "./support";
import { assertZip } from "./validators";

/**
 * Phase 3 gate: batches are genuinely parallel and the main thread stays
 * responsive while they run.
 *
 * Files are synthesised in-page (busy canvases → PNG Files → DataTransfer)
 * rather than checked in: the point is scheduling behaviour, not codec
 * fidelity — the rest of the suite owns byte-level correctness.
 */

const FILE_COUNT = 6;

/** Build N distinct, deliberately-busy PNGs and drop them on the tool. */
async function injectBatch(page: Page, count: number): Promise<void> {
  await page.locator('input[type="file"]').first().waitFor({ state: "attached" });
  await page.evaluate(async (n) => {
    const make = async (seed: number) => {
      const canvas = document.createElement("canvas");
      canvas.width = 2000;
      canvas.height = 1500;
      const ctx = canvas.getContext("2d")!;
      // High-entropy content so every encode pass does real work.
      for (let i = 0; i < 4000; i++) {
        ctx.fillStyle = `hsl(${(i * 7 + seed * 41) % 360}, ${40 + ((i * 13) % 55)}%, ${25 + ((i * 29) % 50)}%)`;
        ctx.fillRect((i * 37 + seed * 61) % 1960, (i * 53) % 1460, 42, 42);
      }
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      return new File([blob!], `batch-${seed}.png`, { type: "image/png" });
    };
    const files: File[] = [];
    for (let seed = 1; seed <= n; seed++) files.push(await make(seed));
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, count);
}

/** Queue-row states as shown in the UI, e.g. ["DONE","RUNNING","QUEUED",…]. */
async function sampleStates(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll("span")]
      .map((s) => s.textContent ?? "")
      .filter((t) => ["DONE", "RUNNING", "QUEUED", "FAILED"].includes(t)),
  );
}

test.describe("worker-pool batch", () => {
  test("compress-image: 6 files complete correctly and concurrently", async ({ page }) => {
    await page.goto("/compress-image");
    await injectBatch(page, FILE_COUNT);

    // Target-size mode forces the binary search (up to 11 encode passes per
    // file), so each file takes long enough that overlap is observable.
    await page.getByRole("button", { name: "Target size" }).click();
    await page.getByLabel("Target file size in KB").fill("300");

    // poolSize()'s clamp, computed from the browser's own value — the pool
    // module isn't importable from page.evaluate (no import map).
    const expectedThreads: number = await page.evaluate(() =>
      Math.max(1, Math.min((navigator.hardwareConcurrency ?? 2) - 1, 4)),
    );
    const run = primaryAction(page, /^Compress$/);
    await run.click();

    // Sample the queue table's states while the batch runs. The rows only
    // say RUNNING once their worker reports progress, so two RUNNING rows in
    // one sample = two workers genuinely in flight.
    let maxRunning = 0;
    for (let i = 0; i < 400; i++) {
      const states = await sampleStates(page);
      maxRunning = Math.max(maxRunning, states.filter((s) => s === "RUNNING").length);
      if (states.length > 0 && states.every((s) => s === "DONE")) break;
      await page.waitForTimeout(25);
    }

    const finalStates = await sampleStates(page);
    expect(finalStates, "all rows should finish").toHaveLength(FILE_COUNT);
    expect(finalStates.every((s) => s === "DONE"), `states: ${finalStates}`).toBe(true);

    // Concurrency: on any machine whose pool has ≥2 workers, at least two
    // files must have been observed running at once. (A sequential for-loop
    // — the old implementation — pins this at 1.)
    if (expectedThreads >= 2) {
      expect(maxRunning, "files observed running simultaneously").toBeGreaterThanOrEqual(2);
    }

    // The honest thread count from the pool, not a seeded number. It sits in
    // the queue's canvas header now; the privacy line stays under the table.
    await expect(page.getByText(/6 FILES · .* IN · \d+ THREADS/)).toBeVisible();
    await expect(page.getByText(/6 DONE · 0 RUNNING · 0 QUEUED/)).toBeVisible();
    // `.first()` is the queue footnote; the rail repeats the phrase below `xl`.
    await expect(page.getByText("RUNS ON THIS DEVICE").first()).toBeVisible();

    // Correctness: the ZIP carries all six outputs and each one decodes.
    const zip = await captureDownload(page, page.getByRole("button", { name: /Download all/ }));
    const names = await assertZip(zip.bytes, { minEntries: FILE_COUNT });
    expect(names).toHaveLength(FILE_COUNT);

    const JSZip = (await import("jszip")).default;
    const opened = await JSZip.loadAsync(zip.bytes);
    for (const name of names) {
      const bytes = Buffer.from(await opened.files[name].async("uint8array"));
      const mime = name.endsWith(".webp") ? "image/webp" : "image/jpeg";
      const dims = await probeImageInPage(page, bytes, mime);
      expect(dims.width, `${name} decodes at full width`).toBe(2000);
      expect(dims.height, `${name} decodes at full height`).toBe(1500);
    }
  });

  test("jpg-to-webp: photos that end up with the same name are all in the ZIP", async ({ page }) => {
    // The same stem twice over: a different extension, and a different folder.
    const PHOTOS: { name: string; rgb: [number, number, number] }[] = [
      { name: "IMG_1.jpg", rgb: [200, 40, 40] },
      { name: "IMG_1.jpeg", rgb: [40, 160, 60] },
      { name: "IMG_1.jpg", rgb: [40, 70, 200] },
    ];
    await page.goto("/jpg-to-webp");
    await page.locator('input[type="file"]').first().waitFor({ state: "attached" });
    await page.evaluate(async (photos) => {
      const dt = new DataTransfer();
      for (const { name, rgb } of photos) {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 48;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = `rgb(${rgb.join(",")})`;
        ctx.fillRect(0, 0, 64, 48);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.95));
        dt.items.add(new File([blob!], name, { type: "image/jpeg" }));
      }
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, PHOTOS);
    await primaryAction(page, /^Convert/).click();
    const all = page.getByRole("button", { name: /Download all/ });
    await expect(all).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, all);

    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(bytes);
    expect(Object.keys(zip.files)).toEqual(["IMG_1.webp", "IMG_1 (2).webp", "IMG_1 (3).webp"]);
    for (const [i, name] of Object.keys(zip.files).entries()) {
      const b64 = await zip.files[name].async("base64");
      const pixel = await page.evaluate(async (data) => {
        const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([raw], { type: "image/webp" }));
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        return [...ctx.getImageData(32, 24, 1, 1).data.slice(0, 3)];
      }, b64);
      // The three colours are over 100 levels apart, so this names the photo.
      const off = Math.max(...pixel.map((v, c) => Math.abs(v - PHOTOS[i].rgb[c])));
      expect(off, `${name} holds the wrong photo: ${pixel}`).toBeLessThanOrEqual(12);
    }
  });

  test.describe("HEIC batches decode a few at a time", () => {
    const COUNT = 10;

    /**
     * Drop `broken` unreadable HEICs, then `COUNT` real ones. Each job is held
     * for `holdMs` on its way to the worker, so photos decoded ahead of need pile
     * up and are counted: `peak` is the most ever decoded and not yet converted.
     */
    async function dropHeics(
      page: Page,
      broken: number,
      holdMs: number,
      deviceMemory = 8,
    ): Promise<() => Promise<number>> {
      await page.addInitScript(({ holdMs, deviceMemory }) => {
        Object.defineProperty(navigator, "deviceMemory", { get: () => deviceMemory });
        const w = window as typeof window & { __live: number; __peak: number };
        w.__live = 0;
        w.__peak = 0;
        const post = Worker.prototype.postMessage as (...a: unknown[]) => void;
        const heard = new WeakSet<Worker>();
        Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) {
          // Decoding runs in one kind of worker and converting in another.
          const decodes = JSON.stringify(a[0])?.includes('"op":"decode"');
          if (!heard.has(this)) {
            heard.add(this);
            this.addEventListener("message", (e) => {
              if (decodes && e.data?.type === "done") w.__peak = Math.max(w.__peak, ++w.__live);
              if (!decodes && (e.data?.type === "done" || e.data?.type === "error")) w.__live--;
            });
          }
          if (decodes) post.apply(this, a);
          else setTimeout(() => post.apply(this, a), holdMs);
        } as typeof Worker.prototype.postMessage;
      }, { holdMs, deviceMemory });
      const heic = (await sample("sample-detail.heic", "image/heic")).buffer.toString("base64");
      await page.goto("/heic-to-jpg");
      await page.locator('input[type="file"]').first().waitFor({ state: "attached" });
      await page.evaluate(
        ({ heic, broken, count }) => {
          const good = Uint8Array.from(atob(heic), (c) => c.charCodeAt(0));
          const dt = new DataTransfer();
          for (let i = 0; i < broken + count; i++) {
            const bytes = i < broken ? good.slice(0, 200) : good;
            dt.items.add(new File([bytes], `IMG_${i}.heic`, { type: "image/heic" }));
          }
          const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
          input.files = dt.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        },
        { heic, broken, count: COUNT },
      );
      return () => page.evaluate(() => (window as typeof window & { __peak: number }).__peak);
    }

    for (const [deviceMemory, limit] of [[8, 4], [4, 2]]) {
    test(`with ${deviceMemory} GB, holds at most ${limit} decoded photos, and unreadable ones do not block the rest`, async ({
      page,
    }) => {
      const peak = await dropHeics(page, 3, 300, deviceMemory);
      await primaryAction(page, /^Convert/).click();
      await expect
        .poll(async () => (await sampleStates(page)).sort().join(), { timeout: 60_000 })
        .toBe([...Array(COUNT).fill("DONE"), ...Array(3).fill("FAILED")].join());
      expect(await peak(), "decoded photos held at once").toBe(limit);
    });
    }

    test("cancelling frees the queue for the next run", async ({ page }) => {
      // Long enough that the first jobs are still running when Cancel lands.
      const peak = await dropHeics(page, 0, 1_500);
      await primaryAction(page, /^Convert/).click();
      await expect.poll(peak, { timeout: 30_000, intervals: [50] }).toBeGreaterThan(0);
      await primaryAction(page, /^Cancel$/).click({ timeout: 5_000 });
      await primaryAction(page, /^Convert/).click();
      await expect
        .poll(async () => (await sampleStates(page)).join(), { timeout: 60_000 })
        .toBe(Array(COUNT).fill("DONE").join());
    });
  });

  // `longtask` PerformanceObserver entries are a Chromium feature.
  test("main thread stays responsive during a batch (no long task > 200 ms)", async ({ page }) => {

    await page.goto("/compress-image");
    await injectBatch(page, FILE_COUNT);
    await page.getByRole("button", { name: "Target size" }).click();
    await page.getByLabel("Target file size in KB").fill("300");

    // Observe long tasks only while the batch runs — file synthesis above is
    // test scaffolding, not the pipeline under test.
    await page.evaluate(() => {
      const w = window as typeof window & { __longTasks?: number[] };
      w.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) w.__longTasks!.push(entry.duration);
      }).observe({ type: "longtask" });
    });

    await primaryAction(page, /^Compress$/).click();
    await expect(page.getByText(/6 DONE · 0 RUNNING · 0 QUEUED/)).toBeVisible({
      timeout: 120_000,
    });

    const longTasks: number[] = await page.evaluate(
      () => (window as typeof window & { __longTasks?: number[] }).__longTasks ?? [],
    );
    const worst = Math.max(0, ...longTasks);
    expect(
      worst,
      `longest main-thread task during the batch was ${Math.round(worst)} ms (all: ${longTasks
        .map((d) => Math.round(d))
        .join(", ")})`,
    ).toBeLessThanOrEqual(200);
  });
});
