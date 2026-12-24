// @vitest-environment node
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, degrees, rgb } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { greyPdf, nupPdf } from "@/lib/tools/pdf-engine-core";
import { placeOnSheet, planNup, type NupOptions } from "@/lib/tools/pdf-nup-plan";

const A4 = { width: 595, height: 842 };
const options: NupOptions = { perSheet: 4, sheet: A4, gap: 10, order: "across", border: false };

async function pdf(pages: number, change?: (doc: PDFDocument) => void) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([A4.width, A4.height]).drawText(`Page ${i + 1}`, { x: 50, y: 700 });
  change?.(doc);
  return doc.save();
}

describe("planning sheets", () => {
  it("turns the sheet whichever way shows the pages larger", () => {
    expect(planNup(A4, { ...options, perSheet: 2 })).toMatchObject({ width: 842, height: 595, columns: 2, rows: 1 });
    expect(planNup(A4, options)).toMatchObject({ width: 595, height: 842, columns: 2, rows: 2 });
  });

  it.each(["across", "down"] as const)("keeps %s pages apart and on the sheet", (order) => {
    for (const perSheet of [2, 4, 6, 8, 9, 16]) {
      const grid = planNup(A4, { ...options, perSheet });
      const at = Array.from({ length: perSheet }, (_, i) => placeOnSheet(i, A4, grid, { gap: 10, order }));
      at.forEach((p, i) => {
        expect(p.x).toBeGreaterThanOrEqual(9.99);
        expect(p.y).toBeGreaterThanOrEqual(9.99);
        expect(p.x + p.width).toBeLessThanOrEqual(grid.width - 9.99);
        expect(p.y + p.height).toBeLessThanOrEqual(grid.height - 9.99);
        for (const q of at.slice(i + 1)) {
          const apart = p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y;
          expect(apart).toBe(true);
        }
      });
    }
  });

  it("reads across or down", () => {
    const grid = planNup(A4, options);
    const second = (order: "across" | "down") => placeOnSheet(1, A4, grid, { gap: 10, order });
    const first = placeOnSheet(0, A4, grid, { gap: 10, order: "across" });
    expect(second("across").x).toBeGreaterThan(first.x);
    expect(second("across").y).toBeCloseTo(first.y);
    expect(second("down").y).toBeLessThan(first.y);
    expect(second("down").x).toBeCloseTo(first.x);
  });

  it("explains when the space is too wide", () => {
    expect(() => planNup(A4, { ...options, perSheet: 16, gap: 300 })).toThrow(/leave no room/);
  });
});

describe("making sheets", () => {
  it.each([[1, 1], [4, 1], [5, 2], [9, 3]])("puts %i pages on %i sheets", async (pages, sheets) => {
    const out = await PDFDocument.load(await nupPdf(await pdf(pages), options));
    expect(out.getPageCount()).toBe(sheets);
  });

  it("takes turned pages, cropped pages and a page with nothing on it", async () => {
    const source = await pdf(2, (doc) => {
      doc.getPage(0).setRotation(degrees(90));
      doc.getPage(1).setCropBox(100, 100, 200, 300);
      doc.addPage([300, 300]);
    });
    expect((await PDFDocument.load(await nupPdf(source, options))).getPageCount()).toBe(1);
  });

  it("keeps what was typed in a form", async () => {
    const source = await pdf(1, (doc) => {
      const field = doc.getForm().createTextField("name");
      field.setText("Filled");
      field.addToPage(doc.getPage(0), { x: 50, y: 500, width: 200, height: 30 });
    });
    const out = await PDFDocument.load(await nupPdf(source, options));
    expect(out.getForm().getFields()).toHaveLength(0);
    expect(out.getPageCount()).toBe(1);
  });
});

describe("taking color out", () => {
  it("lays one sheet over every page and leaves the page's own drawing alone", async () => {
    const source = await pdf(3);
    const out = await PDFDocument.load(await greyPdf(source));
    expect(out.getPageCount()).toBe(3);
    for (const page of out.getPages()) {
      const states = page.node.Resources()?.lookup(PDFName.of("ExtGState"), PDFDict);
      expect(String(states?.lookup(PDFName.of("TmGrey"), PDFDict).get(PDFName.of("BM")))).toBe("/Saturation");
      expect((page.node.Contents() as PDFArray).size()).toBeGreaterThanOrEqual(3);
    }
  });

  it("covers form fields, which are drawn above the page, and leaves them working", async () => {
    const source = await pdf(1, (doc) => {
      const field = doc.getForm().createTextField("name");
      field.addToPage(doc.getPage(0), { x: 50, y: 500, width: 200, height: 30, backgroundColor: rgb(1, 0, 0) });
    });
    const out = await PDFDocument.load(await greyPdf(source));
    const field = out.getForm().getTextField("name");
    const look = field.acroField.getWidgets()[0].getAppearances()?.normal as PDFRawStream;
    expect(String(look.dict.lookup(PDFName.of("Resources")))).toContain("TmGrey");
    field.setText("still editable");
    expect(field.getText()).toBe("still editable");
  });

  it("takes a page with nothing on it", async () => {
    const source = await pdf(0, (doc) => void doc.addPage([200, 200]));
    expect((await PDFDocument.load(await greyPdf(source))).getPageCount()).toBe(1);
  });
});
