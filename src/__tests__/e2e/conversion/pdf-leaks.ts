import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import type { Page } from "@playwright/test";
import { pdfEmbeddedImages } from "./fidelity";

/**
 * Looking for things that should be GONE from a PDF.
 *
 * The other PDF helpers ask whether the right content is there. These ask
 * whether removed content is really absent, which is easy to get wrong: a check
 * that cannot see inside a compressed stream passes every file. So the scanner
 * works on raw bytes with no PDF library in the loop, and every spec that uses
 * it runs it over the SOURCE as well, where it must find each secret.
 *
 * Rendering goes through pdf.js loaded straight from node_modules, never through
 * the app's own code, so the app cannot vouch for itself. It runs in Chromium
 * because a different font fallback would make identical pages look different.
 */

// ── Bytes ───────────────────────────────────────────────────────────────────

/** Every spelling of `secret` a PDF can hold: plain, UTF-16 and hex of either. */
function spellings(secret: string): { name: string; bytes: Buffer }[] {
  const latin = Buffer.from(secret, "latin1");
  const utf16be = Buffer.from(secret, "utf16le").swap16();
  const hexes = [latin, utf16be].flatMap((b) => {
    const hex = b.toString("hex");
    return [hex, hex.toUpperCase()];
  });
  return [
    { name: "plain", bytes: latin },
    { name: "utf-16be", bytes: utf16be },
    { name: "utf-16le", bytes: Buffer.from(secret, "utf16le") },
    ...hexes.map((h) => ({ name: "hex", bytes: Buffer.from(h, "latin1") })),
  ];
}

/**
 * The file itself plus the inflated body of everything between `stream` and
 * `endstream`. Found by scanning, not by walking objects, so an orphaned or
 * unreferenced stream is searched too, and so are object streams, where a
 * modern writer keeps its dictionaries.
 */
export function pdfByteLayers(pdf: Buffer): { where: string; bytes: Buffer }[] {
  const layers = [{ where: "raw file", bytes: pdf }];
  let at = 0;
  for (let n = 0; ; n++) {
    const open = pdf.indexOf("stream", at);
    if (open < 0) break;
    // "endstream" contains "stream".
    if (pdf.subarray(open - 3, open).toString("latin1") === "end") {
      at = open + 6;
      continue;
    }
    let start = open + 6;
    if (pdf[start] === 0x0d) start++;
    if (pdf[start] === 0x0a) start++;
    const end = pdf.indexOf("endstream", start);
    if (end < 0) break;
    try {
      const bytes = zlib.inflateSync(pdf.subarray(start, end), {
        finishFlush: zlib.constants.Z_SYNC_FLUSH,
      });
      layers.push({ where: `stream ${n}`, bytes });
    } catch {
      // Not deflate (a JPEG, say): already searched as part of the raw file.
    }
    at = end + 9;
  }
  return layers;
}

/** Where `secret` survives, as "stream 3 (hex)". Empty means it is gone. */
export function findSecret(pdf: Buffer, secret: string): string[] {
  const forms = spellings(secret);
  return pdfByteLayers(pdf).flatMap(({ where, bytes }) =>
    forms.filter((f) => bytes.includes(f.bytes)).map((f) => `${where} (${f.name})`),
  );
}

// ── Structure ───────────────────────────────────────────────────────────────

async function openPdf(pdf: Buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(pdf),
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  return { pdfjs, doc };
}

/** Everything a PDF can carry besides what is painted on its pages. */
export async function pdfCarriedExtras(pdf: Buffer): Promise<string[]> {
  const { doc } = await openPdf(pdf);
  const found: string[] = [];
  try {
    const { info, metadata } = await doc.getMetadata();
    for (const [key, value] of Object.entries(info as Record<string, unknown>)) {
      // pdf.js fills these in itself for every file.
      if (/^(PDFFormatVersion|Language|EncryptFilterName|Is[A-Z]\w+)$/.test(key) && !value) continue;
      if (key === "PDFFormatVersion") continue;
      found.push(`info.${key}`);
    }
    if (metadata) found.push("XMP metadata");
    if (await doc.getOutline()) found.push("bookmarks");
    if (await doc.getAttachments()) found.push("attachments");
    if (await doc.getFieldObjects()) found.push("form fields");
    if (await doc.getJSActions()) found.push("scripts");
    if (await doc.getPageLabels()) found.push("page labels");
    if (await doc.getMarkInfo()) found.push("tag structure");
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      if ((await page.getAnnotations()).length) found.push(`page ${n} annotations`);
      if (await page.getStructTree()) found.push(`page ${n} structure tree`);
    }
  } finally {
    await doc.loadingTask.destroy();
  }

  // And the dictionaries themselves, for anything pdf.js has no accessor for.
  const { PDFDict, PDFDocument, PDFName } = await import("pdf-lib");
  const raw = await PDFDocument.load(new Uint8Array(pdf), { updateMetadata: false });
  const extra = (dict: { keys(): unknown[] }, allowed: string[]) =>
    dict.keys().map((k) => String(k).slice(1)).filter((k) => !allowed.includes(k));
  found.push(...extra(raw.catalog, ["Type", "Pages"]).map((k) => `catalog /${k}`));
  if (raw.context.trailerInfo.Info) found.push("trailer /Info");
  raw.getPages().forEach((p, i) => {
    const allowed = ["Type", "Parent", "MediaBox", "Resources", "Contents"];
    found.push(...extra(p.node, allowed).map((k) => `page ${i + 1} /${k}`));
    const resources = p.node.Resources();
    if (resources) {
      for (const key of resources.keys()) {
        const value = resources.lookup(key);
        const empty = value instanceof PDFDict && value.keys().length === 0;
        if (key !== PDFName.of("XObject") && !empty) found.push(`page ${i + 1} resource ${String(key)}`);
      }
    }
  });
  return found;
}
export interface PageOps {
  images: number;
  text: number;
  vector: number;
}

/** What each page's content stream actually paints. */
export async function pdfPageOps(pdf: Buffer): Promise<PageOps[]> {
  const { pdfjs, doc } = await openPdf(pdf);
  const { OPS } = pdfjs;
  const IMAGE = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject];
  const TEXT = [
    OPS.beginText, OPS.setFont, OPS.showText, OPS.showSpacedText,
    OPS.nextLineShowText, OPS.nextLineSetSpacingShowText,
  ];
  const VECTOR = [OPS.constructPath, OPS.fill, OPS.stroke, OPS.shadingFill, OPS.paintFormXObjectBegin];
  try {
    const out: PageOps[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const { fnArray } = await (await doc.getPage(n)).getOperatorList();
      const count = (set: number[]) => fnArray.filter((fn) => set.includes(fn)).length;
      out.push({ images: count(IMAGE), text: count(TEXT), vector: count(VECTOR) });
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}

// ── Pixels ──────────────────────────────────────────────────────────────────

export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Pixels cross from the browser as base64; an array of numbers would take minutes. */
function toRaster(r: { width: number; height: number; b64: string }): Raster {
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(Buffer.from(r.b64, "base64")) };
}

const PDFJS_ROUTE = "/__test-pdfjs/";

/**
 * Page `n` as a reader shows it, at exactly `width` × `height` pixels. `page`
 * must already be on the app's origin.
 */
export async function renderPdfPage(
  page: Page,
  pdf: Buffer,
  n: number,
  size: { width: number; height: number },
): Promise<Raster> {
  const route = `**${PDFJS_ROUTE}*`;
  await page.route(route, async (r) => {
    const file = path.basename(new URL(r.request().url()).pathname);
    const body = await readFile(path.resolve(process.cwd(), "node_modules/pdfjs-dist/build", file));
    await r.fulfill({ body, contentType: "text/javascript" });
  });
  try {
    return toRaster(
      await page.evaluate(
        async ({ b64, n, size, base }) => {
          const url = `${location.origin}${base}pdf.min.mjs`;
          // Built at run time, so the test bundler leaves the import alone.
          const load = new Function("u", "return import(u)") as (u: string) => Promise<typeof import("pdfjs-dist")>;
          const pdfjs = await load(url);
          pdfjs.GlobalWorkerOptions.workerSrc = `${location.origin}${base}pdf.worker.min.mjs`;
          const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const doc = await pdfjs.getDocument({ data }).promise;
          try {
            const pdfPage = await doc.getPage(n);
            const viewport = pdfPage.getViewport({ scale: 1 });
            const canvas = document.createElement("canvas");
            canvas.width = size.width;
            canvas.height = size.height;
            await pdfPage.render({
              canvas,
              viewport,
              transform: [size.width / viewport.width, 0, 0, size.height / viewport.height, 0, 0],
            }).promise;
            const { data: rgba } = canvas.getContext("2d")!.getImageData(0, 0, size.width, size.height);
            const out = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve((reader.result as string).split(",")[1]);
              reader.readAsDataURL(new Blob([rgba]));
            });
            return { width: size.width, height: size.height, b64: out };
          } finally {
            await doc.loadingTask.destroy();
          }
        },
        { b64: pdf.toString("base64"), n, size: { width: size.width, height: size.height }, base: PDFJS_ROUTE },
      ),
    );
  } finally {
    await page.unroute(route);
  }
}

/** Displayed page sizes in points: rotation, crop box and UserUnit applied. */
export async function pdfDisplaySizes(pdf: Buffer): Promise<{ width: number; height: number }[]> {
  const { doc } = await openPdf(pdf);
  try {
    return await Promise.all(
      Array.from({ length: doc.numPages }, async (_, i) => {
        const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
        return { width, height };
      }),
    );
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** The image embedded on each page, decoded. Throws unless there is exactly one. */
export async function pdfPageRasters(page: Page, pdf: Buffer): Promise<Raster[]> {
  const out: Raster[] = [];
  for (const [i, image] of (await pdfEmbeddedImages(pdf)).entries()) {
    if (image.page !== i + 1) throw new Error(`expected one image per page, got page ${image.page} at ${i}`);
    out.push(
      toRaster(
        await page.evaluate(
          async ({ b64, type }) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes], { type }));
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(bitmap, 0, 0);
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const b64Out = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve((reader.result as string).split(",")[1]);
              reader.readAsDataURL(new Blob([data]));
            });
            return { width: canvas.width, height: canvas.height, b64: b64Out };
          },
          { b64: image.file.bytes.toString("base64"), type: image.file.mime },
        ),
      ),
    );
  }
  return out;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const insideBox = (r: Raster, b: Box) => ({
  x0: Math.floor(b.x * r.width),
  y0: Math.floor(b.y * r.height),
  x1: Math.ceil((b.x + b.width) * r.width),
  y1: Math.ceil((b.y + b.height) * r.height),
});

/**
 * The brightest channel value anywhere in the box, edge pixels included, and
 * again ignoring a `margin` where JPEG lets a bright neighbour ring inwards.
 */
export function brightestInBox(r: Raster, box: Box, margin = 8): { all: number; core: number } {
  const { x0, y0, x1, y1 } = insideBox(r, box);
  let all = 0;
  let core = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * r.width + x) * 4;
      const v = Math.max(r.data[p], r.data[p + 1], r.data[p + 2]);
      all = Math.max(all, v);
      if (x >= x0 + margin && x < x1 - margin && y >= y0 + margin && y < y1 - margin) core = Math.max(core, v);
    }
  }
  return { all, core };
}

/**
 * How far two same-size renders differ OUTSIDE the boxes: the mean, and the
 * worst 16×16 tile. The tile is what notices one missing word on a white page,
 * which a page-wide mean averages away. `margin` skips the ringing at an edge.
 */
export function differenceOutside(
  a: Raster,
  b: Raster,
  boxes: Box[],
  margin = 12,
): { mean: number; worstTile: number; compared: number } {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`different sizes: ${a.width}×${a.height} and ${b.width}×${b.height}`);
  }
  const zones = boxes.map((box) => insideBox(a, box));
  let sum = 0;
  let compared = 0;
  let worstTile = 0;
  for (let ty = 0; ty < a.height; ty += 16) {
    for (let tx = 0; tx < a.width; tx += 16) {
      let tile = 0;
      let n = 0;
      for (let y = ty; y < Math.min(ty + 16, a.height); y++) {
        for (let x = tx; x < Math.min(tx + 16, a.width); x++) {
          if (zones.some((z) => x >= z.x0 - margin && x < z.x1 + margin && y >= z.y0 - margin && y < z.y1 + margin)) continue;
          const p = (y * a.width + x) * 4;
          tile += (Math.abs(a.data[p] - b.data[p]) + Math.abs(a.data[p + 1] - b.data[p + 1]) + Math.abs(a.data[p + 2] - b.data[p + 2])) / 3;
          n++;
        }
      }
      sum += tile;
      compared += n;
      if (n >= 64) worstTile = Math.max(worstTile, tile / n);
    }
  }
  return { mean: compared ? sum / compared : Infinity, worstTile, compared };
}
