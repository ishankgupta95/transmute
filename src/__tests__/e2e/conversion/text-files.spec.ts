import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { load } from "js-yaml";
import { captureDownload } from "./support";

/**
 * Big text goes to a worker and small text does not, so both routes have to
 * give the same right answer. Everything here starts from a file.
 */
const ROWS = 20_000;
const people = Array.from({ length: ROWS }, (_, id) => ({
  id,
  name: `Person ${id}, "Ünïcode"`,
  city: id % 3 ? "Zürich" : "東京",
}));
const json = JSON.stringify(people);
const csv = ["id,name,city", ...people.map((p) => `${p.id},"${p.name.replaceAll('"', '""')}",${p.city}`)].join("\n");

async function open(page: Page, slug: string, name: string, text: string, nth = 0) {
  if (!page.url().endsWith(slug)) await page.goto(`/${slug}`);
  await page
    .locator("[data-tool-surface] input[type=file]")
    .nth(nth)
    .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
}

async function save(page: Page): Promise<{ name: string; text: string }> {
  const button = page
    .locator("[data-tool-surface]")
    .getByRole("button", { name: /^Download/ })
    .first();
  await expect(button).toBeVisible({ timeout: 60_000 });
  const { name, bytes } = await captureDownload(page, button);
  return { name, text: bytes.toString("utf8") };
}

test("json-to-yaml converts a big file without losing a row", async ({ page }) => {
  await open(page, "json-to-yaml", "people.json", json);
  const out = await save(page);
  expect(out.name).toBe("people.yaml");
  expect(load(out.text)).toEqual(people);
});

test("json-formatter opens, formats and saves a big file", async ({ page }) => {
  await open(page, "json-formatter", "people.json", json);
  const out = await save(page);
  expect(out.name).toBe("people.json");
  expect(out.text).toBe(JSON.stringify(people, null, 2));
  await expect(page.locator("[data-tool-surface]")).toContainText("Showing the first");
});

test("csv-to-json opens, converts and saves a big file", async ({ page }) => {
  await open(page, "csv-to-json", "people.csv", csv);
  const out = await save(page);
  expect(out.name).toBe("people.json");
  expect(JSON.parse(out.text)).toEqual(people.map((p) => ({ ...p, id: String(p.id) })));
});

test("json-to-csv opens, converts and saves a big file", async ({ page }) => {
  await open(page, "json-to-csv", "people.json", json);
  const out = await save(page);
  expect(out.name).toBe("people.csv");
  expect(out.text).toBe(csv);
});

test("sort-dedupe-lines sorts a big file", async ({ page }) => {
  const lines = Array.from({ length: 60_000 }, (_, i) => String((i * 7919) % 50_000).padStart(6, "0"));
  await open(page, "sort-dedupe-lines", "ids.txt", lines.join("\n"));
  const out = await save(page);
  expect(out.text.trim().split("\n")).toEqual([...new Set(lines)].sort());
});

test("text-diff compares two opened files", async ({ page }) => {
  const line = (i: number) => `line ${i} of the file\n`;
  const left = Array.from({ length: 3000 }, (_, i) => line(i)).join("");
  await open(page, "text-diff", "a.txt", left, 0);
  await open(page, "text-diff", "b.txt", left.replace("line 1500 of", "line 1500 in"), 1);
  const surface = page.locator("[data-tool-surface]");
  await expect(surface.locator("[aria-label='Diff output'] .text-success")).toHaveText("in", {
    timeout: 30_000,
  });
  await expect(surface.locator("[aria-label='Diff output'] .text-error")).toHaveText("of");
});

test("two texts with nothing in common do not lock the page", async ({ page }) => {
  const words = (seed: number) =>
    Array.from({ length: 40_000 }, (_, i) => ((i * 7919 + seed) % 99_991).toString(36)).join(" ");
  await open(page, "text-diff", "a.txt", words(1), 0);
  await open(page, "text-diff", "b.txt", words(50_000), 1);
  // Still answering while the comparison runs: a frozen page would time out.
  await page.getByRole("button", { name: "By line" }).click({ timeout: 5_000 });
  await expect(page.locator("[aria-label='Diff output']")).toBeVisible({ timeout: 30_000 });
});

test("a file that is not text is refused in words", async ({ page }) => {
  await page.goto("/json-formatter");
  await page.locator("[data-tool-surface] input[type=file]").setInputFiles({
    name: "photo.json",
    mimeType: "application/json",
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 0, 2]),
  });
  await expect(page.locator("[data-tool-surface] [role=alert]")).toBeVisible();
});

test("a file too long to edit is shown in part, used in full, and can be cleared", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { longest: number };
    w.longest = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.longest = Math.max(w.longest, entry.duration);
    }).observe({ type: "longtask", buffered: true });
  });
  await page.goto("/csv-to-json");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => ((window as unknown as { longest: number }).longest = 0));

  await open(page, "csv-to-json", "people.csv", csv);
  const surface = page.locator("[data-tool-surface]");
  const box = surface.getByRole("textbox").first();
  await expect(box).toHaveAttribute("readonly", "");
  expect((await box.inputValue()).length).toBeLessThan(csv.length);
  await expect(surface).toContainText(`All ${csv.length.toLocaleString("en-US")} characters are used`);
  const out = await save(page);
  expect(JSON.parse(out.text)).toHaveLength(ROWS);
  // Drawing the whole file in the box held the page for most of a second.
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest);
  console.log(`csv-to-json longest pause: ${Math.round(longest)} ms`);
  expect(longest).toBeLessThan(500);

  await surface.getByRole("button", { name: "Clear" }).first().click();
  await expect(box).toHaveValue("");
  await expect(box).toBeEditable();
});
