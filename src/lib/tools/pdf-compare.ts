import { throwIfAborted } from "@/lib/utils/abort";
import { loadPdfjsDocument, renderPageFromDoc } from "./pdf-engine";
import { foldPdfTextItems, type PdfTextFragment } from "./pdf-text";

/** Which pages of two PDFs belong together, and what differs on each. */

export interface PagePair {
  /** 1-based page numbers. null where the other file has no such page. */
  left: number | null;
  right: number | null;
  textChanged: boolean;
  /** Share of the page that looks different, 0–1. */
  changedArea: number;
}

export interface PdfComparison {
  pairs: PagePair[];
  leftText: string[];
  rightText: string[];
}

export type PdfDoc = Awaited<ReturnType<typeof loadPdfjsDocument>>;
export { loadPdfjsDocument };

type Bag = Map<string, number>;

function wordsOf(text: string): Bag {
  const bag: Bag = new Map();
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    bag.set(word, (bag.get(word) ?? 0) + 1);
  }
  return bag;
}
const total = (bag: Bag) => [...bag.values()].reduce((n, v) => n + v, 0);

/** Share of words two pages have in common, 0–1. */
function likeness(a: Bag, b: Bag): number {
  const size = total(a) + total(b);
  // Two pages with no text (scans) may well be the same page: a weak yes.
  if (size === 0) return 0.5;
  let shared = 0;
  for (const [word, count] of a) shared += Math.min(count, b.get(word) ?? 0);
  return (2 * shared) / size;
}

/** Pages less alike than this are two different pages, not one edited page. */
const SAME_PAGE = 0.3;
/** How far apart matching pages may be in a long document. */
const REACH = 60;

/** Pair up pages so an inserted page does not make every later one "changed". */
export function alignPages(left: readonly string[], right: readonly string[]): [number | null, number | null][] {
  const a = left.map(wordsOf);
  const b = right.map(wordsOf);
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const best = new Float64Array((n + 1) * width);
  const match = new Float32Array((n + 1) * width).fill(-1);
  const reach = Math.max(REACH, Math.abs(n - m) + 10);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const at = i * width + j;
      best[at] = Math.max(best[at + width], best[at + 1]);
      if (Math.abs(i - j) > reach) continue;
      const score = left[i] === right[j] && left[i] ? 1 : likeness(a[i], b[j]);
      if (score < SAME_PAGE) continue;
      match[at] = score;
      best[at] = Math.max(best[at], score + best[at + width + 1]);
    }
  }
  const pairs: [number | null, number | null][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const at = i * width + j;
    if (match[at] >= 0 && Math.abs(best[at] - (match[at] + best[at + width + 1])) < 1e-6) {
      pairs.push([i++, j++]);
    } else if (best[at + width] >= best[at + 1]) pairs.push([i++, null]);
    else pairs.push([null, j++]);
  }
  while (i < n) pairs.push([i++, null]);
  while (j < m) pairs.push([null, j++]);
  return pairs;
}

const CELL = 8;
/** Summed over red, green and blue. Less is smoothing at the edge of a letter. */
const VISIBLE = 90;
/**
 * The same sum for a cell's average color. Smoothing leaves the average where
 * it was, so a much smaller step here is still a real change: a pale highlight,
 * or a colored block that turned gray.
 */
const VISIBLE_ON_AVERAGE = 18;

export interface PictureDifference {
  /** Cells of 8×8 pixels that differ, as [column, row]. */
  cells: [number, number][];
  columns: number;
  rows: number;
}

/** Where two drawings of the same size look different. */
export function comparePictures(
  a: { data: Uint8ClampedArray; width: number; height: number },
  b: { data: Uint8ClampedArray },
): PictureDifference {
  const { width, height } = a;
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const counts = new Uint8Array(columns * rows);
  const pixels = new Uint8Array(columns * rows);
  /** Red, green and blue of b minus a, added up over each cell. */
  const drift = new Int32Array(columns * rows * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const cell = Math.floor(y / CELL) * columns + Math.floor(x / CELL);
      let off = 0;
      for (let channel = 0; channel < 3; channel++) {
        const step = b.data[i + channel] - a.data[i + channel];
        drift[cell * 3 + channel] += step;
        off += Math.abs(step);
      }
      pixels[cell]++;
      if (off > VISIBLE) counts[cell]++;
    }
  }
  const cells: [number, number][] = [];
  counts.forEach((n, i) => {
    const average =
      (Math.abs(drift[i * 3]) + Math.abs(drift[i * 3 + 1]) + Math.abs(drift[i * 3 + 2])) / pixels[i];
    if (n >= 3 || average > VISIBLE_ON_AVERAGE) cells.push([i % columns, Math.floor(i / columns)]);
  });
  return { cells, columns, rows };
}

/** Two pages drawn on canvases of one size, so they can be laid over each other. */
export async function drawPair(
  left: { doc: PdfDoc; page: number },
  right: { doc: PdfDoc; page: number },
  scale: number,
): Promise<{ left: HTMLCanvasElement; right: HTMLCanvasElement; difference: PictureDifference }> {
  const drawn = [
    await renderPageFromDoc(left.doc, left.page, scale),
    await renderPageFromDoc(right.doc, right.page, scale),
  ];
  const width = Math.max(...drawn.map((c) => c.width));
  const height = Math.max(...drawn.map((c) => c.height));
  const [a, b] = drawn.map((canvas) => {
    if (canvas.width === width && canvas.height === height) return canvas;
    const wider = document.createElement("canvas");
    wider.width = width;
    wider.height = height;
    const ctx = wider.getContext("2d");
    if (!ctx) throw new Error("Your browser could not open a canvas for this page.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(canvas, 0, 0);
    return wider;
  });
  const pixels = (canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Your browser could not open a canvas for this page.");
    return ctx.getImageData(0, 0, width, height);
  };
  return { left: a, right: b, difference: comparePictures(pixels(a), pixels(b)) };
}

async function pageTexts(doc: PdfDoc, onPage: () => void, signal?: AbortSignal): Promise<string[]> {
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    throwIfAborted(signal);
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    texts.push(foldPdfTextItems(items.filter((i): i is typeof i & PdfTextFragment => "str" in i)));
    page.cleanup();
    onPage();
  }
  return texts;
}

/** Small is enough to see that something moved, and quick enough for long files. */
const CHECK_SCALE = 1;

export async function comparePdfs(
  left: PdfDoc,
  right: PdfDoc,
  { onProgress, signal }: { onProgress?: (percent: number) => void; signal?: AbortSignal } = {},
): Promise<PdfComparison> {
  const pages = left.numPages + right.numPages;
  let read = 0;
  const onPage = () => onProgress?.((++read / pages) * 30);
  const leftText = await pageTexts(left, onPage, signal);
  const rightText = await pageTexts(right, onPage, signal);
  const aligned = alignPages(leftText, rightText);

  const pairs: PagePair[] = [];
  for (const [i, j] of aligned) {
    throwIfAborted(signal);
    if (i === null || j === null) {
      pairs.push({ left: i === null ? null : i + 1, right: j === null ? null : j + 1, textChanged: true, changedArea: 1 });
    } else {
      const drawn = await drawPair({ doc: left, page: i + 1 }, { doc: right, page: j + 1 }, CHECK_SCALE);
      const { cells, columns, rows } = drawn.difference;
      for (const canvas of [drawn.left, drawn.right]) canvas.width = canvas.height = 0;
      pairs.push({
        left: i + 1,
        right: j + 1,
        textChanged: leftText[i] !== rightText[j],
        changedArea: cells.length / (columns * rows),
      });
    }
    onProgress?.(30 + (pairs.length / aligned.length) * 70);
  }
  return { pairs, leftText, rightText };
}

/** The result as a text file: every page, and the words that changed on it. */
export async function comparisonAsText(names: [string, string], found: PdfComparison): Promise<string> {
  const { diffTexts } = await import("./text-diff");
  const lines = [`${names[0]} → ${names[1]}`, ""];
  for (const pair of found.pairs) {
    lines.push(pairLabel(pair));
    if (pair.left === null || pair.right === null) continue;
    const left = found.leftText[pair.left - 1];
    const right = found.rightText[pair.right - 1];
    if (left === right) {
      if (pair.changedArea > 0) lines.push("  Looks different, with the same words.");
      continue;
    }
    for (const part of diffTexts(left, { right, mode: "words" })) {
      const words = part.value.replace(/\s+/g, " ").trim();
      if (words && (part.added || part.removed)) lines.push(`  ${part.added ? "+" : "-"} ${words}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export const isChanged = (p: PagePair) =>
  p.left === null || p.right === null || p.textChanged || p.changedArea > 0;

export function pairLabel(p: PagePair): string {
  if (p.left === null) return `Page ${p.right} added`;
  if (p.right === null) return `Page ${p.left} removed`;
  const name = p.left === p.right ? `Page ${p.left}` : `Page ${p.left} → ${p.right}`;
  return `${name} ${isChanged(p) ? "changed" : "same"}`;
}
