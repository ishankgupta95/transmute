import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { captureDownload, downloadAffordance, primaryAction, toolError, uploadFixture } from "./support";
import { regionMeanInPage } from "./fidelity";

/**
 * PDFs that rely on data every reader is expected to bring along: character
 * maps for Asian text, and the standard fonts. Without the files under
 * `/pdfjs/` the text is missing and the tool still reports success.
 */
async function pdf(font: Record<string, unknown>, text: string, descendant?: Record<string, unknown>): Promise<Buffer> {
  const { PDFDocument, PDFName } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  const dict = doc.context.obj({ Type: "Font", ...font } as never) as unknown as import("pdf-lib").PDFDict;
  if (descendant) {
    dict.set(PDFName.of("DescendantFonts"), doc.context.obj([doc.context.register(doc.context.obj(descendant as never))]));
  }
  page.node.setFontDictionary(PDFName.of("F1"), doc.context.register(dict) as never);
  page.node.addContentStream(doc.context.register(doc.context.stream(`BT /F1 150 Tf 30 45 Td ${text} Tj ET`)));
  return Buffer.from(await doc.save());
}

test("pdf-to-text reads Chinese that needs a character map", async ({ page }) => {
  const { PDFString } = await import("pdf-lib");
  const buffer = await pdf(
    { Subtype: "Type0", BaseFont: "STSong-Light-GBK-EUC-H", Encoding: "GBK-EUC-H" },
    "<C4E3BAC3>", // 你好 in GBK
    {
      Type: "Font",
      Subtype: "CIDFontType0",
      BaseFont: "STSong-Light",
      CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("GB1"), Supplement: 2 },
      DW: 1000,
    },
  );
  await page.goto("/pdf-to-text");
  await uploadFixture(page, { name: "zh.pdf", mimeType: "application/pdf", buffer });
  const pane = page.locator('pre[aria-label="Extracted text"]');
  await expect(pane, `extraction failed: ${await toolError(page)}`).toContainText("你好", { timeout: 60_000 });
});

test("pdf-to-png draws a symbol from a standard font the file does not carry", async ({ page }) => {
  const asked: number[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/pdfjs/standard_fonts/")) asked.push(r.status());
  });
  const buffer = await pdf({ Subtype: "Type1", BaseFont: "ZapfDingbats" }, "(n)"); // a solid square
  await page.goto("/pdf-to-png");
  await uploadFixture(page, { name: "box.pdf", mimeType: "application/pdf", buffer });
  await primaryAction(page, /Convert to images/).click();
  const dl = downloadAffordance(page);
  await expect(dl, `render failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
  const { bytes } = await captureDownload(page, dl);
  const middle = await regionMeanInPage(page, { bytes, mime: "image/png" }, { x0: 0.35, x1: 0.55, y0: 0.4, y1: 0.6 });
  expect(middle.r, "the square is not there").toBeLessThan(20);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((s) => s === 200)).toBe(true);
});
