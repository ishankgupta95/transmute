import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { captureDownload, downloadAffordance, primaryAction, toolError, uploadFixture } from "./support";
import { regionMeanInPage } from "./fidelity";

/**
 * Pages whose picture is stored the way scanners store it.
 *
 * pdfjs keeps these decoders in separate files. When it cannot load one it logs
 * a warning and draws nothing, so the tool reports success and hands over a
 * white page. Only the pixels show the difference.
 */

/** 120x80 — red, green / blue, white. */
const JPEG_2000 =
  "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAUAAAAHgAAwcHAAAAAAAPY29scgEAAAAAABAAAAP4anAyY/9P/1EALwAAAAAAeAAAAFAAAAAAAAAAAAAAAHgAAABQAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAUEBAAB/1wAE0BASEhQSEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS4z/5AACgAAAAADcQAB/5PfgHgOMvZHCAKljZhd63HKIVPfgHAgg0jhcG4uowbEfWXns9+AcBle8S8wNp7WKMcAOLFnz8AmfgFR+AMAFNHQP111m4o/EGBCD203cJuE3xCRNz/GiMfaDw+oIgfOEBAw949T0o8TrfQlUgSJ5xCKKsPD6gaPtCID5AYU4g5SVvcLQGBgoYkg4xCKK8/AOh9QpB9QQCTgJp+cPkQO/ha/NehGBxbAo61pyE32fhwRAy1YSZny/38i9psJ8oVGX8faGQfOOgHwiCFtKaLkCrJ0xVeFbyiuucRdE7EY/H6iLcrZIvDr+MPqCYfUHwB0QCTXxNHe6o8IXwnD2uzV0PboFrv15JjoYyLxLD/H2jMfaNQfUEiBoowAHISUeGeBWoGjUSH49cIFprGFtQ+jX+9FubZ8gEaYDMTN6fNbVVl+z+pibtYHP/iBtOR65IM6CNrD6hOH1CkB8gc2niwR78Hxs1tWtPV8awbMStjfgsRcy/9pSs3rsEQAAAOSE3O5z4+BtdbCnv8/wfONj7RmAfCMgkPhNR0jZFnROm+Jf19DpBunxfs31o8zIaNBePvk00G3DztUgDOBtORw3V/H2jsfaSQ+0JBahZTcgEliT7INP7tcynAT65LdplrW9ZvPT1GrUanwhF4bmPspATP2cZ6VLALRyKdQ5kJRyR5oziFAGfi9ZVWKg7jcq2tfLbZo18faPw+oggfOGFnZkjEEHGQTJbSVKW11dsBldpfjDNdVFhLgSHhDur+5vQRDMnEUvpoHflLDBjUADA05qItCNQ7QGQc4QUgAB7jc4QQSU8Hzk4+0kgPkCrlwO5sNjwWZ8pexx1i5z9ABKwOpxYRv6yQwi1j3g7z08j3mJ/jC119pKg6c/CTYYSEjAt+Rhk+43OEEP8faPx9pLD7QUIlAMcsXCZgsIwiORbCMJBYoxifGBdxjaUYOryc2fI/il2KkWRK80qEYSC1LVCMJCU4GiGEfVckhLlkgADCO9ukfQpgj5HnYqb/H2icPqEYHzhDoWSdsdpZV/DAMJBn8FBAABhIS5IjKo8IaZxG/a5g4BhG9yx/kediVwfOWj7RuA+QI6Fkna4/zVfwwDCAV/QBgxizcpELSkeKWCqTZuYJ4BhIK94UIwkJTgYDcDNZxLAAwj+R52JD/2Q==";
/** 120x80, 1-bit, CCITT Group 4 — black top left, and a small bar lower right. */
const FAX_G4 = "KWBZ////////////+TUDwKP//5A8FwP////////////8f//4AIAI";

async function scannedPage(filter: "JPXDecode" | "CCITTFaxDecode"): Promise<Buffer> {
  const { PDFDocument, PDFName, PDFRawStream } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const page = doc.addPage([120, 80]);
  const fax = filter === "CCITTFaxDecode";
  const dict = doc.context.obj({
    Type: "XObject",
    Subtype: "Image",
    Width: 120,
    Height: 80,
    ColorSpace: fax ? "DeviceGray" : "DeviceRGB",
    BitsPerComponent: fax ? 1 : 8,
    Filter: filter,
    ...(fax ? { DecodeParms: { K: -1, Columns: 120, Rows: 80, BlackIs1: true } } : {}),
  });
  const image = PDFRawStream.of(dict, Buffer.from(fax ? FAX_G4 : JPEG_2000, "base64"));
  page.node.setXObject(PDFName.of("Scan"), doc.context.register(image));
  page.node.addContentStream(doc.context.register(doc.context.stream("q 120 0 0 80 0 0 cm /Scan Do Q")));
  return Buffer.from(await doc.save());
}

const CASES = [
  {
    filter: "JPXDecode",
    name: "JPEG 2000",
    corners: { topLeft: [200, 40, 40], topRight: [40, 160, 60], lowLeft: [40, 70, 200], lowRight: [255, 255, 255] },
  },
  {
    filter: "CCITTFaxDecode",
    name: "fax",
    corners: { topLeft: [0, 0, 0], topRight: [255, 255, 255], lowLeft: [255, 255, 255], lowRight: [0, 0, 0] },
  },
] as const;

for (const { filter, name, corners } of CASES) {
  test(`pdf-to-png shows a page scanned as ${name}`, async ({ page }) => {
    await page.goto("/pdf-to-png");
    await uploadFixture(page, { name: "scan.pdf", mimeType: "application/pdf", buffer: await scannedPage(filter) });
    await primaryAction(page, /Convert to images/).click();
    const dl = downloadAffordance(page);
    await expect(dl, `render failed: ${await toolError(page)}`).toBeVisible({ timeout: 60_000 });
    const { bytes } = await captureDownload(page, dl);

    // Fractions of the page, each well inside one block of the picture.
    const spots = {
      topLeft: { x0: 0.1, x1: 0.4, y0: 0.1, y1: 0.4 },
      topRight: { x0: 0.6, x1: 0.9, y0: 0.1, y1: 0.4 },
      lowLeft: { x0: 0.1, x1: 0.4, y0: 0.6, y1: 0.9 },
      lowRight: { x0: 0.7, x1: 0.88, y0: 0.67, y1: 0.83 },
    };
    for (const key of Object.keys(spots) as (keyof typeof spots)[]) {
      const mean = await regionMeanInPage(page, { bytes, mime: "image/png" }, spots[key]);
      const [r, g, b] = corners[key];
      expect(Math.abs(mean.r - r), `${key} red ${mean.r}`).toBeLessThan(12);
      expect(Math.abs(mean.g - g), `${key} green ${mean.g}`).toBeLessThan(12);
      expect(Math.abs(mean.b - b), `${key} blue ${mean.b}`).toBeLessThan(12);
    }
  });
}
