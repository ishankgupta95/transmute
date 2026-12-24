import { Buffer } from "node:buffer";
import { expect, test, type Page } from "@playwright/test";
import type { FixtureFile } from "../helpers";
import { pdfPageTexts } from "./fidelity";
import {
  brightestInBox,
  differenceOutside,
  findSecret,
  pdfCarriedExtras,
  pdfDisplaySizes,
  pdfPageOps,
  pdfPageRasters,
  renderPdfPage,
  type Box,
} from "./pdf-leaks";
import { captureDownload, downloadAffordance, primaryAction, sample, toolError, uploadFixture, watchOffOrigin } from "./support";

/**
 * /redact-pdf — is what was covered really GONE?
 *
 * The source holds a different secret in every place a PDF can keep one, so a
 * survivor names where it came from. Each check also runs on the source, where
 * it must find what it is looking for, and once on the output of the WRONG
 * method (a black rectangle drawn over the original page), which must fail.
 * A leak check that has never failed is not evidence.
 */

const SECRET = {
  text: "ZQXTEXT7741",
  rotated: "ZQXROTATED7742",
  cropped: "ZQXCROPPED7743",
  unmarked: "ZQXUNMARKED7744",
  metadata: "ZQXMETADATA7745",
  xmp: "ZQXXMP7746",
  annotation: "ZQXANNOT7747",
  link: "ZQXLINK7748",
  field: "ZQXFIELD7749",
  bookmark: "ZQXBOOKMARK7750",
  attachment: "ZQXATTACH7751",
  script: "ZQXSCRIPT7752",
  hiddenLayer: "ZQXLAYER7753",
  pageLabel: "ZQXLABEL7754",
} as const;

interface Cover extends Box {
  page: number;
}

/** What the boxes must cover, as fractions of each page AS DISPLAYED. */
const COVERS: Cover[] = [
  { page: 1, x: 0.1, y: 0.1, width: 0.5, height: 0.06 },
  { page: 2, x: 0.2, y: 0.3, width: 0.6, height: 0.1 },
  { page: 3, x: 0.15, y: 0.5, width: 0.7, height: 0.08 },
  { page: 5, x: 0.25, y: 0.6, width: 0.5, height: 0.1 },
];
const PAGE_COUNT = 5;

async function buildSource(): Promise<FixtureFile> {
  const { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, degrees, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const { context } = doc;

  /**
   * Draw a page's furniture through a DISPLAYED-fraction coordinate system, so
   * the same call works on a turned or cropped page: a red band holding the
   * secret in white, exactly where its cover goes, and coloured blocks around
   * it that must survive.
   */
  const paint = (
    size: [number, number],
    rotate: 0 | 90 | 270,
    crop: { x: number; y: number; width: number; height: number } | null,
    n: number,
    secret: string,
  ) => {
    const page = doc.addPage(size);
    page.setRotation(degrees(rotate));
    if (crop) page.setCropBox(crop.x, crop.y, crop.width, crop.height);
    const v = crop ?? { x: 0, y: 0, width: size[0], height: size[1] };
    const shown = rotate === 0 ? [v.width, v.height] : [v.height, v.width];
    // Displayed point (px right, py down) to user space.
    const at = (px: number, py: number) =>
      rotate === 0
        ? { x: v.x + px, y: v.y + v.height - py }
        : rotate === 90
          ? { x: v.x + py, y: v.y + px }
          : { x: v.x + v.width - py, y: v.y + v.height - px };
    const rect = (b: Box, color: ReturnType<typeof rgb>) => {
      const a = at(b.x * shown[0], b.y * shown[1]);
      const c = at((b.x + b.width) * shown[0], (b.y + b.height) * shown[1]);
      page.drawRectangle({
        x: Math.min(a.x, c.x),
        y: Math.min(a.y, c.y),
        width: Math.abs(a.x - c.x),
        height: Math.abs(a.y - c.y),
        color,
      });
    };
    const write = (text: string, fx: number, fy: number, sizePt: number, color = rgb(0, 0, 0)) =>
      page.drawText(text, { ...at(fx * shown[0], fy * shown[1]), size: sizePt, font, color, rotate: degrees(rotate) });

    write(`Page ${n}`, 0.1, 0.07, 14);
    rect({ x: 0.05, y: 0.8, width: 0.3, height: 0.1 }, rgb(0.1, 0.4, 0.8));
    rect({ x: 0.65, y: 0.8, width: 0.3, height: 0.1 }, rgb(0.1 + n * 0.15, 0.7, 0.2));
    write("Keep this line readable", 0.1, 0.76, 11);
    const cover = COVERS.find((c) => c.page === n);
    if (cover) {
      rect(cover, rgb(0.9, 0.1, 0.1));
      write(secret, cover.x + 0.02, cover.y + cover.height * 0.7, 12, rgb(1, 1, 1));
    } else {
      write(secret, 0.1, 0.4, 12);
    }
    return page;
  };

  const p1 = paint([612, 792], 0, null, 1, SECRET.text);
  paint([612, 792], 90, null, 2, SECRET.rotated);
  paint([700, 900], 0, { x: 90, y: 120, width: 500, height: 640 }, 3, SECRET.cropped);
  const p4 = paint([595.28, 841.89], 0, null, 4, SECRET.unmarked);
  paint([420, 595], 270, null, 5, "last page");

  // Document details, both homes.
  doc.setTitle(SECRET.metadata);
  doc.setAuthor("Someone");
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description>${SECRET.xmp}</dc:description></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  doc.catalog.set(
    PDFName.of("Metadata"),
    context.register(context.flateStream(xmp, { Type: "Metadata", Subtype: "XML" })),
  );

  // A comment on page 1, and links on the unmarked page 4 pointing at page 1.
  const note = context.register(
    context.obj({
      Type: "Annot", Subtype: "Text", Rect: [500, 700, 520, 720],
      Contents: PDFHexString.fromText(SECRET.annotation),
    }),
  );
  p1.node.set(PDFName.of("Annots"), context.obj([note]));
  const toPage1 = context.register(
    context.obj({ Type: "Annot", Subtype: "Link", Rect: [50, 50, 200, 70], Border: [0, 0, 0], Dest: [p1.ref, "Fit"] }),
  );
  const toUrl = context.register(
    context.obj({
      Type: "Annot", Subtype: "Link", Rect: [50, 80, 200, 100], Border: [0, 0, 0],
      A: { Type: "Action", S: "URI", URI: PDFString.of(`https://example.test/${SECRET.link}`) },
    }),
  );
  p4.node.set(PDFName.of("Annots"), context.obj([toPage1, toUrl]));

  // A form field placed inside page 1's cover, so its value is also painted.
  const field = doc.getForm().createTextField("reference");
  field.setText(SECRET.field);
  field.addToPage(p1, { x: 612 * 0.36, y: 792 * (1 - 0.155), width: 130, height: 16, borderWidth: 0 });

  // Bookmark, page labels, script, attachment.
  const outlines = context.nextRef();
  const item = context.register(
    context.obj({ Title: PDFHexString.fromText(SECRET.bookmark), Parent: outlines, Dest: [p1.ref, "Fit"] }),
  );
  context.assign(outlines, context.obj({ Type: "Outlines", First: item, Last: item, Count: 1 }));
  doc.catalog.set(PDFName.of("Outlines"), outlines);
  doc.catalog.set(
    PDFName.of("PageLabels"),
    context.obj({ Nums: [0, { P: PDFString.of(SECRET.pageLabel), S: "D" }] }),
  );
  doc.addJavaScript("note", `var hidden = "${SECRET.script}";`);
  await doc.attach(Buffer.from(`attached: ${SECRET.attachment}`), "notes.txt", { mimeType: "text/plain" });

  // A layer that is switched off: invisible on screen, present in the file.
  const layer = context.register(context.obj({ Type: "OCG", Name: PDFString.of("Hidden") }));
  doc.catalog.set(
    PDFName.of("OCProperties"),
    context.obj({ OCGs: [layer], D: { Order: [layer], OFF: [layer], ON: [] } }),
  );
  const fontKey = p4.node.newFontDictionary("HiddenFont", font.ref);
  p4.node.set(
    PDFName.of("Resources"),
    context.obj({ ...Object.fromEntries(p4.node.Resources()!.entries().map(([k, v]) => [k.decodeText(), v])), Properties: { Layer: layer } }),
  );
  p4.node.addContentStream(
    context.register(
      context.flateStream(`/OC /Layer BDC BT ${fontKey} 12 Tf 60 300 Td (${SECRET.hiddenLayer}) Tj ET EMC`),
    ),
  );

  return { name: "case-file.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
}

/** The tempting wrong method: black rectangles over the original pages. */
async function drawRectanglesOver(source: Buffer): Promise<Buffer> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.load(new Uint8Array(source));
  for (const c of COVERS) {
    const page = doc.getPage(c.page - 1);
    const box = page.getCropBox();
    const turn = page.getRotation().angle;
    const [w, h] = turn ? [box.height, box.width] : [box.width, box.height];
    const [l, t, cw, ch] = [c.x * w, c.y * h, c.width * w, c.height * h];
    const at =
      turn === 0
        ? { x: box.x + l, y: box.y + box.height - t - ch, width: cw, height: ch }
        : turn === 90
          ? { x: box.x + t, y: box.y + l, width: ch, height: cw }
          : { x: box.x + box.width - t - ch, y: box.y + box.height - l - cw, width: ch, height: cw };
    page.drawRectangle({ ...at, color: rgb(0, 0, 0) });
  }
  return Buffer.from(await doc.save());
}

/** Every reason to say this file still holds something it should not. */
async function leaks(pdf: Buffer): Promise<string[]> {
  const found: string[] = [];
  (await pdfPageTexts(pdf)).forEach((t, i) => t && found.push(`page ${i + 1} text: ${t.slice(0, 40)}`));
  (await pdfPageOps(pdf)).forEach((ops, i) => {
    if (ops.text) found.push(`page ${i + 1} draws text`);
    if (ops.vector) found.push(`page ${i + 1} draws vectors`);
    if (ops.images !== 1) found.push(`page ${i + 1} paints ${ops.images} images`);
  });
  for (const [name, secret] of Object.entries(SECRET)) {
    for (const where of findSecret(pdf, secret)) found.push(`secret "${name}" in ${where}`);
  }
  found.push(...(await pdfCarriedExtras(pdf)));
  return found;
}

const stage = (page: Page) => page.locator('[data-redact-stage="edit"]');

async function setBox(page: Page, box: Box): Promise<void> {
  // Position last: the page keeps a box on the paper, so a wide box at its
  // default position would be pushed left.
  for (const [label, value] of [
    ["Left", 0], ["Top", 0],
    ["Width", box.width], ["Height", box.height],
    ["Left", box.x], ["Top", box.y],
  ] as const) {
    await page.getByLabel(`${label} of the selected box, percent of the page`).fill(String(+(value * 100).toFixed(4)));
  }
}

async function goToPage(page: Page, n: number): Promise<void> {
  await page.getByLabel("Page", { exact: true }).fill(String(n));
  await expect(page.getByAltText(new RegExp(`^Page ${n}[. ]`))).toBeVisible({ timeout: 30_000 });
}

async function redact(page: Page, source: FixtureFile, covers: Cover[], dpi?: 150 | 300) {
  await page.goto("/redact-pdf");
  await uploadFixture(page, source);
  await expect(stage(page)).toBeVisible({ timeout: 30_000 });
  const run = primaryAction(page, /^Redact PDF$/);
  await expect(run, "nothing to redact yet").toBeDisabled();
  for (const cover of covers) {
    await goToPage(page, cover.page);
    await page.getByRole("button", { name: "Add box", exact: true }).click();
    await setBox(page, cover);
  }
  if (dpi) await page.getByRole("button", { name: `${dpi} DPI` }).click();
  await run.click();
  await expect(downloadAffordance(page), `error: ${await toolError(page)}`).toBeVisible({ timeout: 90_000 });
  return captureDownload(page, downloadAffordance(page));
}

test.describe("redact-pdf", () => {
  test.setTimeout(180_000);

  test("CONTROL: the source holds every secret, and the scanner finds each one", async () => {
    const source = (await buildSource()).buffer;
    for (const [name, secret] of Object.entries(SECRET)) {
      expect(findSecret(source, secret), `the scanner cannot see the ${name} secret`).not.toEqual([]);
    }
    const texts = await pdfPageTexts(source);
    expect(texts[0]).toContain(SECRET.text);
    expect(texts[1]).toContain(SECRET.rotated);
    expect(texts[2]).toContain(SECRET.cropped);
    expect(texts[3]).toContain(SECRET.unmarked);
    const extras = (await pdfCarriedExtras(source)).join(" | ");
    for (const wanted of ["info.Title", "XMP metadata", "bookmarks", "attachments", "form fields", "scripts", "page labels", "page 1 annotations", "page 4 annotations"]) {
      expect(extras, `the structure check cannot see: ${wanted}`).toContain(wanted);
    }
    expect((await pdfPageOps(source)).every((o) => o.text > 0 && o.vector > 0)).toBe(true);
  });

  test("CONTROL: a black rectangle over the page is caught", async ({ page }) => {
    await page.goto("/redact-pdf");
    const wrong = await drawRectanglesOver((await buildSource()).buffer);
    // It LOOKS redacted, which is what makes it dangerous...
    const { width, height } = (await pdfDisplaySizes(wrong))[0];
    const seen = await renderPdfPage(page, wrong, 1, { width: Math.round(width), height: Math.round(height) });
    // (Left part only: the form field is drawn on top of the rectangle.)
    expect(brightestInBox(seen, { ...COVERS[0], width: 0.24 }, 2).core, "the rectangle does hide it on screen").toBe(0);
    // ...and every kind of check still reports it.
    const found = (await leaks(wrong)).join("\n");
    for (const [name, secret] of Object.entries(SECRET)) {
      expect(findSecret(wrong, secret), `${name} should have survived the wrong method`).not.toEqual([]);
    }
    for (const kind of [/page 1 text:/, /page 1 draws text/, /page 4 paints 0 images/, /annotations/, /bookmarks/, /attachments/, /form fields/, /info\.Title/]) {
      expect(found).toMatch(kind);
    }
  });

  test("nothing covered or hidden survives, and the rest still matches", async ({ page }) => {
    const source = await buildSource();
    const offOrigin = watchOffOrigin(page);
    const { name, bytes } = await redact(page, source, COVERS);
    expect(name).toBe("case-file-redacted.pdf");
    expect(await leaks(bytes), "the finished file still carries something").toEqual([]);

    // Displayed sizes, page by page.
    const sizes = await pdfDisplaySizes(bytes);
    const wanted = await pdfDisplaySizes(source.buffer);
    expect(sizes.length).toBe(PAGE_COUNT);
    sizes.forEach((s, i) => {
      expect(s.width, `page ${i + 1} width`).toBeCloseTo(wanted[i].width, 1);
      expect(s.height, `page ${i + 1} height`).toBeCloseTo(wanted[i].height, 1);
    });

    const rasters = await pdfPageRasters(page, bytes);
    expect(rasters.length).toBe(PAGE_COUNT);
    for (let n = 1; n <= PAGE_COUNT; n++) {
      const out = rasters[n - 1];
      // 200 DPI unless asked otherwise.
      expect(out.width).toBe(Math.ceil((wanted[n - 1].width * 200) / 72 - 1e-6));
      const covers = COVERS.filter((c) => c.page === n);
      for (const cover of covers) {
        const lit = brightestInBox(out, cover);
        expect(lit.core, `page ${n}: inside the box is not black`).toBeLessThanOrEqual(2);
        // Up to the last pixel. The band behind it is bright red with white
        // text, so an uncovered edge row reads 230 or more.
        expect(lit.all, `page ${n}: an edge of the box is showing`).toBeLessThanOrEqual(60);
      }
      const original = await renderPdfPage(page, source.buffer, n, { width: out.width, height: out.height });
      const diff = differenceOutside(original, out, covers);
      const label = `page ${n}: ${JSON.stringify(diff)}`;
      expect(diff.compared, label).toBeGreaterThan(out.width * out.height * 0.5);
      expect(diff.mean, label).toBeLessThanOrEqual(1);
      expect(diff.worstTile, label).toBeLessThanOrEqual(12);
    }

    offOrigin.expectNoneCarries(["case-file", ...Object.values(SECRET)]);
    expect(
      (await page.evaluate(() => performance.getEntriesByType("resource").map((r) => r.name))).filter((u) => /ffmpeg|qpdf/i.test(u)),
    ).toEqual([]);
  });

  test("boxes drawn, moved, resized and nudged land where the page shows them", async ({ page }) => {
    const source = await buildSource();
    await page.goto("/redact-pdf");
    await uploadFixture(page, source);
    await expect(stage(page)).toBeVisible({ timeout: 30_000 });
    await stage(page).scrollIntoViewIfNeeded();
    const drag = async (from: [number, number], to: [number, number]) => {
      const r = (await stage(page).boundingBox())!;
      await page.mouse.move(r.x + from[0] * r.width, r.y + from[1] * r.height);
      await page.mouse.down();
      await page.mouse.move(r.x + ((from[0] + to[0]) / 2) * r.width, r.y + ((from[1] + to[1]) / 2) * r.height);
      await page.mouse.move(r.x + to[0] * r.width, r.y + to[1] * r.height);
      await page.mouse.up();
    };
    const field = async (label: string) =>
      Number(await page.getByLabel(`${label} of the selected box, percent of the page`).inputValue()) / 100;
    const box = page.getByRole("button", { name: /^Box 1 on page 1/ });

    // A click is not a box.
    await drag([0.5, 0.5], [0.5, 0.5]);
    await expect(box).toHaveCount(0);

    // Drawn up and to the left, then moved, then its corner dragged out.
    await drag([0.5, 0.3], [0.2, 0.2]);
    await expect(box).toBeVisible();
    expect(await field("Left")).toBeCloseTo(0.2, 1);
    await drag([0.35, 0.25], [0.3, 0.13]);
    expect(await field("Top")).toBeCloseTo(0.08, 1);
    await drag([0.45, 0.18], [0.62, 0.17]);
    const before = { left: await field("Left"), width: await field("Width") };
    expect(before.left + before.width).toBeCloseTo(0.62, 1);

    await box.focus();
    await page.keyboard.press("ArrowLeft");
    expect(await field("Left")).toBeCloseTo(before.left - 0.005, 3);
    await page.keyboard.press("Shift+ArrowRight");
    expect(await field("Width")).toBeCloseTo(before.width + 0.005, 3);

    // A second box, deleted from the keyboard.
    await page.getByRole("button", { name: "Add box", exact: true }).click();
    await page.getByRole("button", { name: /^Box 2 on page 1/ }).focus();
    await page.keyboard.press("Delete");
    await expect(page.getByRole("button", { name: /^Box 2 on page 1/ })).toHaveCount(0);

    await box.focus();
    const drawn: Box = { x: await field("Left"), y: await field("Top"), width: await field("Width"), height: await field("Height") };
    await primaryAction(page, /^Redact PDF$/).click();
    await expect(downloadAffordance(page)).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, downloadAffordance(page));
    const [first] = await pdfPageRasters(page, bytes);
    // 1e-3 inside the shown numbers, which are rounded to 0.01%.
    const inner = { x: drawn.x + 1e-3, y: drawn.y + 1e-3, width: drawn.width - 2e-3, height: drawn.height - 2e-3 };
    // 16 px in: JPEG keeps colour in 16 px blocks, so a bright edge can reach
    // that far and no further (measured: 11 levels at 8 px, 0 at 16).
    const middle = 16;
    expect(Math.min(inner.width * first.width, inner.height * first.height)).toBeGreaterThan(middle * 3);
    expect(brightestInBox(first, inner, middle).core).toBeLessThanOrEqual(2);
    const original = await renderPdfPage(page, source.buffer, 1, first);
    expect(differenceOutside(original, first, [drawn]).worstTile).toBeLessThanOrEqual(12);
  });

  test("the preview after a run is the finished file, and editing discards it", async ({ page }) => {
    await redact(page, await buildSource(), [COVERS[0]], 150);
    const shown = page.locator('[data-redact-stage="result"] img');
    await expect(shown).toBeVisible();
    await expect(page.getByAltText("Page 1 of the finished file")).toBeVisible();
    await goToPage(page, 4);
    await page.getByRole("button", { name: "Edit boxes" }).click();
    await expect(downloadAffordance(page), "an outdated file must not stay downloadable").toHaveCount(0);
    await expect(primaryAction(page, /^Redact PDF$/)).toBeEnabled();
  });

  test("300 DPI is sharper, and an oversized page is reduced and says so", async ({ page }) => {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    doc.addPage([300, 200]);
    doc.addPage([3000, 500]);
    const big: FixtureFile = { name: "wide.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
    const { bytes } = await redact(page, big, [{ page: 2, x: 0.8, y: 0.2, width: 0.2, height: 0.5 }], 300);
    const [a, b] = await pdfPageRasters(page, bytes);
    expect([a.width, a.height]).toEqual([1250, 834]);
    expect(b.width).toBe(8192);
    expect(brightestInBox(b, { x: 0.8, y: 0.2, width: 0.2, height: 0.5 }).all).toBeLessThanOrEqual(60);
    await expect(page.getByText(/lower resolution was used: page 2 \(196 DPI\)/)).toBeVisible();
  });

  test("cancel stops the run and makes no file", async ({ page }) => {
    await page.goto("/redact-pdf");
    await uploadFixture(page, await sample("sample-doc-60p.pdf", "application/pdf"));
    await expect(stage(page)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Add box", exact: true }).click();
    await page.getByRole("button", { name: "300 DPI" }).click();
    await primaryAction(page, /^Redact PDF$/).click();
    await primaryAction(page, /^Cancel$/).click();
    await expect(primaryAction(page, /^Redact PDF$/)).toBeEnabled();
    await expect(downloadAffordance(page)).toHaveCount(0);
  });

  test("a damaged file and a password-protected one get the house messages", async ({ page }) => {
    await page.goto("/redact-pdf");
    await uploadFixture(page, { name: "bad.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
    await expect(page.getByText(/could not be read — the file is damaged or is not a PDF/)).toBeVisible({ timeout: 30_000 });
    await expect(primaryAction(page, /^Redact PDF$/)).toBeDisabled();

    await page.goto("/protect-pdf");
    await uploadFixture(page, await buildSource());
    for (const input of await page.locator('[data-tool-surface] input[type="password"]').all()) await input.fill("hunter2");
    await page.locator("[data-tool-surface]").getByRole("button", { name: /protect/i }).last().click();
    await expect(downloadAffordance(page)).toBeVisible({ timeout: 60_000 });
    const locked = await captureDownload(page, downloadAffordance(page));
    await page.goto("/redact-pdf");
    await uploadFixture(page, { name: "locked.pdf", mimeType: "application/pdf", buffer: locked.bytes });
    await expect(page.getByText(/This PDF is password-protected/)).toBeVisible({ timeout: 30_000 });
  });
});
