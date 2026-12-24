import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { convert, downloadAffordance, captureDownload, primaryAction, SAMPLES, uploadFixture } from "./support";
import { compareImages, expectSameImage, fixtureBarColour, pdfPageTexts, regionMeanInPage } from "./fidelity";
import { placeOnSheet, planNup } from "../../../lib/tools/pdf-nup-plan";

/** Combined pictures, sheets, gray pages, comparisons, locked files and data. */

const chip = (page: Page, group: string, label: string) =>
  page.getByRole("group", { name: group, exact: true }).getByRole("button", { name: label, exact: true });

const textFile = (name: string, body: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(body) });

/** The pages of a PDF as PNGs, drawn by the site's own tested converter. */
async function pagesAsPng(page: Page, pdf: Buffer): Promise<Buffer[]> {
  await page.goto("/pdf-to-png");
  await uploadFixture(page, { name: "made.pdf", mimeType: "application/pdf", buffer: pdf });
  await primaryAction(page, /^Convert/).click();
  const all = page.getByRole("button", { name: /Download all \(ZIP\)/ });
  await expect(all).toBeVisible({ timeout: 60_000 });
  const { bytes } = await captureDownload(page, all);
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return Promise.all(names.map((n) => zip.files[n].async("nodebuffer")));
}

test("combine-images puts each picture whole, upright and in order", async ({ page }) => {
  const [first, second, drawing] = [await SAMPLES.jpg(), await SAMPLES.jpgPortrait(), await SAMPLES.svg()];
  const { bytes } = await convert(page, {
    slug: "combine-images",
    input: [first, second, drawing],
    action: /^Combine images/,
    setup: async (p) => {
      await expect(p.locator("[data-tool-surface]")).toContainText("3");
      await chip(p, "File format", "PNG").click();
    },
  });
  // Heights are all 800: 800x600 becomes 1067 wide, 600x800 stays, 2:1 becomes 1600.
  const rects = [{ x: 0, width: 1067 }, { x: 1067, width: 600 }, { x: 1667, width: 1600 }];
  const source = { bytes, mime: "image/png" };
  for (const [i, picture] of [first, second].entries()) {
    const diff = await compareImages(page, source, { bytes: picture.buffer, mime: picture.mimeType }, {
      crop: { x: rects[i].x, y: 0, width: rects[i].width, height: 800 },
    });
    expectSameImage(diff, { label: `picture ${i + 1}` });
  }
  // The drawing's purple circle and green box, at their places in a 240x120 box.
  const total = 3267;
  const at = (x: number, y: number) => {
    const cx = (rects[2].x + (x / 240) * 1600) / total;
    return regionMeanInPage(page, source, { x0: cx - 0.005, x1: cx + 0.005, y0: y / 120 - 0.02, y1: y / 120 + 0.02 });
  };
  const circle = await at(60, 60);
  const box = await at(170, 60);
  expect([circle.width, circle.height]).toEqual([total, 800]);
  expect([circle.r, circle.g, circle.b].map(Math.round)).toEqual([0x91, 0x84, 0xd9]);
  expect([box.r, box.g, box.b].map(Math.round)).toEqual([0x7e, 0xe0, 0xa8]);
});

test("pdf-pages-per-sheet shrinks every page into its own place", async ({ page }) => {
  const { bytes } = await convert(page, {
    slug: "pdf-pages-per-sheet",
    input: await SAMPLES.pdf(),
    action: /^Create sheets/,
    setup: async (p) => {
      await chip(p, "Pages per sheet", "4").click();
      await chip(p, "Space between pages", "None").click();
    },
  });
  const texts = await pdfPageTexts(bytes);
  expect(texts).toHaveLength(2);
  expect([...texts[0].matchAll(/\bPage (\d)\b/g)].map((m) => m[1])).toEqual(["1", "2", "3", "4"]);
  expect([...texts[1].matchAll(/\bPage (\d)\b/g)].map((m) => m[1])).toEqual(["5"]);

  const [sheet] = await pagesAsPng(page, bytes);
  const a4 = { width: 595, height: 842 };
  const options = { perSheet: 4, sheet: { width: 595.28, height: 841.89 }, gap: 0, order: "across", border: false } as const;
  const grid = planNup(a4, options);
  for (let n = 1; n <= 4; n++) {
    const p = placeOnSheet(n - 1, a4, grid, options);
    // The colored bar: 80–515 pt across and 88–112 pt up the original page.
    const mean = await regionMeanInPage(page, { bytes: sheet, mime: "image/png" }, {
      x0: (p.x + 80 * p.scale) / grid.width,
      x1: (p.x + 515 * p.scale) / grid.width,
      y0: 1 - (p.y + 112 * p.scale) / grid.height,
      y1: 1 - (p.y + 88 * p.scale) / grid.height,
    });
    const want = fixtureBarColour(n);
    for (const c of ["r", "g", "b"] as const) {
      expect(Math.abs(mean[c] - want[c]), `page ${n}'s bar is not in cell ${n}`).toBeLessThan(6);
    }
  }
});

test.describe("grayscale-pdf", () => {
  for (const [method, keepsText] of [["Keep text", true], ["Pages as pictures", false]] as const) {
    test(`${method}: no color shows, and light stays light`, async ({ page }) => {
      const { name, bytes } = await convert(page, {
        slug: "grayscale-pdf",
        input: await SAMPLES.pdf(),
        action: /^Make grayscale/,
        setup: (p) => chip(p, "Method", method).click(),
      });
      expect(name).toBe("sample-doc-grayscale.pdf");
      expect((await pdfPageTexts(bytes)).map((t) => /Page \d/.test(t))).toEqual(Array(5).fill(keepsText));
      const pages = await pagesAsPng(page, bytes);
      expect(pages).toHaveLength(5);
      for (const [i, png] of pages.entries()) {
        const bar = await regionMeanInPage(page, { bytes: png, mime: "image/png" }, {
          x0: 80 / 595, x1: 515 / 595, y0: 730 / 842, y1: 754 / 842,
        });
        const { r, g, b } = fixtureBarColour(i + 1);
        expect(Math.max(bar.r, bar.g, bar.b) - Math.min(bar.r, bar.g, bar.b), `page ${i + 1} still has color`).toBeLessThan(2);
        expect(Math.abs(bar.g - (0.3 * r + 0.59 * g + 0.11 * b)), `page ${i + 1} changed lightness`).toBeLessThan(6);
        const paper = await regionMeanInPage(page, { bytes: png, mime: "image/png" }, { x0: 0.01, x1: 0.06, y0: 0.4, y1: 0.6 });
        expect(Math.min(paper.r, paper.g, paper.b)).toBeGreaterThan(253);
      }
    });
  }
});

test("compare-pdf names the changed, added and unchanged pages", async ({ page }) => {
  const make = async (pages: string[]) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const text of pages) doc.addPage([595, 842]).drawText(text, { x: 60, y: 700, size: 14, font, maxWidth: 470 });
    return Buffer.from(await doc.save());
  };
  const [rent, pets, keys] = [
    "Rent is due on the first day of every month and is paid by bank transfer to the owner.",
    "Pets are welcome in the garden and in the kitchen but never on the good sofa upstairs.",
    "Keys must be handed back on the last morning together with the parking card and the fob.",
  ];
  const added = "Smoking is allowed on the balcony only and ashtrays are emptied by whoever fills them.";
  await page.goto("/compare-pdf");
  const input = () => page.locator('[data-tool-surface] input[type="file"]');
  await uploadFixture(page, { name: "old.pdf", mimeType: "application/pdf", buffer: await make([rent, pets, keys]) });
  await expect(page.getByText("old.pdf")).toBeVisible();
  await input().last().setInputFiles({
    name: "new.pdf",
    mimeType: "application/pdf",
    buffer: await make([rent, added, pets, keys.replace("last", "second")]),
  });
  await primaryAction(page, /^Compare/).click();
  await expect(primaryAction(page, /^Save the list/)).toBeEnabled({ timeout: 30_000 });
  const { bytes } = await captureDownload(page, primaryAction(page, /^Save the list/));
  const list = bytes.toString("utf8");
  expect(list).toMatch(/2.*added/i);
  expect(list).toContain("- last");
  expect(list).toContain("+ second");
  expect(list).not.toMatch(/Pets are welcome/);
  await expect(page.locator("[data-tool-surface]")).toContainText(/different/i);
});

test("encrypt-file gives back the same bytes and name, and only for the password", async ({ page }) => {
  const input = await SAMPLES.pdf60();
  const password = "seven blue otters";
  const locked = await convert(page, {
    slug: "encrypt-file",
    input,
    action: /^Encrypt file/,
    setup: async (p) => {
      const boxes = p.locator('[data-tool-surface] input[type="password"]');
      await boxes.nth(0).fill(password);
      await boxes.nth(1).fill(password);
    },
  });
  expect(locked.name).toBe("sample-doc-60p.pdf.locked");
  expect(locked.bytes.includes(Buffer.from("%PDF"))).toBe(false);
  const file = { name: "renamed.locked", mimeType: "application/octet-stream", buffer: locked.bytes };

  await page.goto("/encrypt-file");
  await uploadFixture(page, file);
  const box = page.locator('[data-tool-surface] input[type="password"]').first();
  await box.fill("seven blue otter");
  await primaryAction(page, /^Decrypt file/).click();
  await expect(page.getByRole("alert").filter({ hasText: "does not open this file" })).toBeVisible();
  await expect(downloadAffordance(page)).toHaveCount(0);
  await box.fill(password);
  await primaryAction(page, /^Decrypt file/).click();
  await expect(downloadAffordance(page)).toBeVisible();
  const opened = await captureDownload(page, downloadAffordance(page));
  expect(opened.name).toBe(input.name);
  expect(opened.bytes.equals(input.buffer)).toBe(true);
});

test("csv-to-excel survives the trip to Excel and back", async ({ page }) => {
  const csv = 'id,name,when,amount\n007,"Zoë, Ann",2024-03-01,12.5\n12345678901234567890,=1+1,2024-03-02,1E5\n';
  const { name, bytes } = await convert(page, {
    slug: "csv-to-excel",
    input: textFile("people.csv", csv),
    action: /^Create Excel file/,
  });
  expect(name).toBe("people.xlsx");
  const sheet = await (await JSZip.loadAsync(bytes)).file("xl/worksheets/sheet1.xml")!.async("string");
  expect(sheet).toContain("<v>45352</v>");
  expect(sheet).toContain("<v>12.5</v>");
  expect(sheet).not.toContain("<f>");
  for (const text of ["007", "12345678901234567890", "=1+1", "1E5"]) expect(sheet).toContain(`>${text}</t>`);

  await page.goto("/xlsx-to-csv");
  await uploadFixture(page, { name, mimeType: "application/octet-stream", buffer: bytes });
  const surface = page.locator("[data-tool-surface]");
  await expect(surface).toContainText("007");
  await expect(surface).toContainText("12345678901234567890");
  await expect(surface).toContainText("Zoë, Ann");
});

test("json-to-excel gives nested values their own columns", async ({ page }) => {
  const json = '[{"id":1234567890123456789,"address":{"city":"Paris"},"ok":true},{"id":2}]';
  const { name, bytes } = await convert(page, {
    slug: "json-to-excel",
    input: textFile("api.json", json),
    action: /^Create Excel file/,
  });
  expect(name).toBe("api.xlsx");
  const sheet = await (await JSZip.loadAsync(bytes)).file("xl/worksheets/sheet1.xml")!.async("string");
  for (const text of ["address.city", "Paris", "1234567890123456789"]) expect(sheet).toContain(`>${text}</t>`);
  expect(sheet).toMatch(/t="b"[^>]*><v>1<\/v>/);
});

test("json-compare lists what changed and ignores order of keys", async ({ page }) => {
  await page.goto("/json-compare");
  const boxes = page.locator("[data-tool-surface] textarea");
  await boxes.nth(0).fill('{"a":1,"tags":["x","y"]}');
  await boxes.nth(1).fill('{"tags":["y","x"],"a":2}');
  const found = page.getByLabel("Differences").last();
  await expect(found).toContainText("$.a");
  await expect(found).toContainText("$.tags");
  await chip(page, "Lists", "Any order").click();
  await expect(found).not.toContainText("$.tags");
  await expect(found).toContainText("$.a");
});

test("xml-to-json saves what it shows", async ({ page }) => {
  await page.goto("/xml-to-json");
  await page.locator("[data-tool-surface] textarea").first().fill('<r id="7"><a>1</a><a>007</a><b/></r>');
  await expect(page.getByLabel("JSON output").last()).toContainText('"@id"');
  await chip(page, "Values", "Read numbers").click();
  await expect(page.getByLabel("JSON output").last()).toContainText("1,");
  const { bytes } = await captureDownload(page, primaryAction(page, /^Save JSON/));
  expect(JSON.parse(bytes.toString())).toEqual({ r: { "@id": 7, a: [1, "007"], b: null } });
});
