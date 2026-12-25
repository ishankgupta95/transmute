import type { loadPdfjsDocument } from "@/lib/tools/pdf-engine";

/* ── Marks ───────────────────────────────────────────────────────────────── */

export type EditKind = "text" | "image" | "whiteout" | "draw";

export const EDIT_LABEL: Record<EditKind, string> = {
  text: "Text",
  image: "Image",
  whiteout: "Whiteout",
  draw: "Ink",
};

/** A picture prepared for embedding — see `prepareImage` for the EXIF half. */
export interface EditImage {
  name: string;
  /** What goes to the engine: the original bytes, or the re-encoded ones. */
  bytes: Uint8Array;
  type: "image/png" | "image/jpeg";
  /** Object URL of exactly those bytes, so the preview is the embedded picture. */
  url: string;
  /** The picture's own pixel size, which is what sets the drawn aspect ratio. */
  width: number;
  height: number;
  sourceSize: number;
  /** The EXIF Orientation the file carried. 1 means "as stored". */
  orientation: number;
  /** True when the rotation had to be baked in, which costs a re-encode. */
  reencoded: boolean;
}

/**
 * One mark, in ONE coordinate space: percent of the page AS DISPLAYED, from
 * its top-left corner. That is `PdfStampCommon.at` (and `PdfRectStamp.size`)
 * multiplied by 100 and nothing else, so the number in a field, the shape on
 * the preview and the fraction handed to the engine are the same quantity.
 * `PixelateImageUI` established the rule; it is the reason a drag and a typed
 * number can never disagree, and the reason four of the five verbs are fully
 * operable from a keyboard.
 *
 * Deliberately flat rather than a discriminated union: every mark shares the
 * placement editor, and a union would mean four parallel field blocks that
 * drift. Fields a kind does not use are simply not read for that kind — the
 * `stampFor` switch below is the single place that decides which.
 */
export interface Edit {
  id: number;
  kind: EditKind;
  /** 1-based, matching the PAGE field. Converted to 0-based only in `stampFor`. */
  page: number;
  x: number;
  y: number;
  /** Whiteout: box width. Image: width, with the height following the picture. */
  width: number;
  /** Whiteout only. */
  height: number;
  /** Text only. */
  text: string;
  /** Text only, in points. */
  fontSize: number;
  /** Text only. */
  bold: boolean;
  /** Text colour, or ink colour. Whiteout is white by definition. */
  colour: string;
  /** Percent; divided by 100 on the way into the stamp. */
  opacity: number;
  /** Ink only, in points. */
  strokeWidth: number;
  /** Ink only. FRACTIONS of the displayed page, in draw order — the engine's own unit. */
  points: { x: number; y: number }[];
  /** Image only. */
  image: EditImage | null;
}

export type EditDefaults = Omit<Edit, "id" | "kind" | "page">;

export const EDIT_DEFAULTS: Record<EditKind, EditDefaults> = {
  text: {
    x: 12, y: 20, width: 0, height: 0,
    text: "New text", fontSize: 12, bold: false,
    colour: "#111111", opacity: 100, strokeWidth: 2, points: [], image: null,
  },
  image: {
    x: 12, y: 20, width: 30, height: 0,
    text: "", fontSize: 12, bold: false,
    colour: "#111111", opacity: 100, strokeWidth: 2, points: [], image: null,
  },
  whiteout: {
    x: 12, y: 20, width: 48, height: 6,
    text: "", fontSize: 12, bold: false,
    colour: "#ffffff", opacity: 100, strokeWidth: 2, points: [], image: null,
  },
  draw: {
    x: 0, y: 0, width: 0, height: 0,
    text: "", fontSize: 12, bold: false,
    colour: "#e0245e", opacity: 100, strokeWidth: 2, points: [], image: null,
  },
};

export const INK_SWATCHES = [
  { value: "#111111", label: "Black" },
  { value: "#e0245e", label: "Red" },
  { value: "#1f6feb", label: "Blue" },
  { value: "#1a7f37", label: "Green" },
  { value: "#b35c00", label: "Amber" },
] as const;

/** Under this, a pointer gesture is a click that MOVES a mark, not a resize. */
export const MIN_DRAG_PERCENT = 1.5;

/**
 * How far the pointer must travel before a stroke records another point, in
 * percent of the page. A raw `pointermove` stream is hundreds of samples for
 * one flick, and EVERY sample becomes its own `page.drawLine` call in the
 * content stream (pdf-engine-core.ts, the `path` branch of `drawStamp`), so an
 * undecimated stroke is both a fatter file and a slower save for a line nobody
 * can see the extra detail in.
 */
export const MIN_STROKE_STEP = 0.35;

/** A hard ceiling on one stroke, for the same reason. */
export const MAX_STROKE_POINTS = 600;

/**
 * pdf-lib leaves `lineHeight` at the `PDFPage` default of 24 and `stampPdf`
 * never overrides it, so a text mark's second and later lines land 24 points
 * below the one before WHATEVER font size you pick. The preview spaces its own
 * lines by exactly this number, so the surface carries the quirk instead of a
 * rail sentence having to.
 */
export const TEXT_LINE_HEIGHT_PT = 24;

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * The two formats a PDF can hold directly, sniffed from the BYTES.
 *
 * Names and MIME types lie — a WebP saved as `logo.png` is a file the picker's
 * `accept` list waves through and `embedPng` then rejects with a parser
 * internal. Same rule `AddImageToPdfUI` uses, kept local for the same reason:
 * `images-to-pdf-prep.ts` statically imports the HEIC and TIFF decoders and
 * this page has no use for them.
 */
export function sniffImageType(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return "image/png";
  return null;
}

/** The quality the images→PDF family re-encodes at, for the EXIF redraw below. */
export const REENCODE_JPEG_QUALITY = 0.92;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value * 10) / 10));
}

export function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Pull a mark back onto the page.
 *
 * Not decoration: `fractionToUserSpace` clamps the ANCHOR to 0..1
 * (pdf-stamp-core.ts) while the SIZE is taken from there unclamped, so a
 * rectangle wider than the page runs off the edge in the download while the
 * preview would happily draw it inside the frame. Keeping the rectangle on the
 * page keeps the two pictures identical.
 *
 * The origin is bounded to 99.5 rather than 100 because the extent below is
 * clamped into `100 - x`: an origin of 99.8 would hand `clampNumber` a max
 * under its own min, which returns the max — i.e. a NEGATIVE width, which
 * draws nothing in SVG and a back-to-front rectangle in the PDF.
 */
export function normaliseEdit(edit: Edit): Edit {
  const x = clampNumber(edit.x, 0, 99.5);
  const y = clampNumber(edit.y, 0, 99.5);
  return {
    ...edit,
    x,
    y,
    width:
      edit.kind === "whiteout"
        ? clampNumber(edit.width, 0.5, 100 - x)
        : edit.kind === "image"
          ? clampNumber(edit.width, 1, 100 - x)
          : edit.width,
    height: edit.kind === "whiteout" ? clampNumber(edit.height, 0.5, 100 - y) : edit.height,
    opacity: clampNumber(edit.opacity, 5, 100),
    fontSize: clampNumber(edit.fontSize, 4, 144),
    strokeWidth: clampNumber(edit.strokeWidth, 0.25, 24),
  };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The bounding box of a stroke, in percent of the page. */
export function strokeBounds(points: readonly { x: number; y: number }[]): Rect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = points[0].x;
  let minY = points[0].y;
  let maxX = points[0].x;
  let maxY = points[0].y;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: minX * 100,
    y: minY * 100,
    width: (maxX - minX) * 100,
    height: (maxY - minY) * 100,
  };
}

/**
 * Where a mark's X/Y fields point.
 *
 * A stroke has no stored anchor — its geometry IS its point list — so its
 * origin is derived from the bounding box. That is what lets the X and Y
 * fields move a stroke a keyboard could never have drawn.
 */
export function editOrigin(edit: Edit): { x: number; y: number } {
  if (edit.kind !== "draw") return { x: edit.x, y: edit.y };
  const box = strokeBounds(edit.points);
  return { x: Math.round(box.x * 10) / 10, y: Math.round(box.y * 10) / 10 };
}

/**
 * Move a mark so its origin lands at (x, y).
 *
 * A stroke is TRANSLATED, and the translation is clamped as a whole rather
 * than point by point — clamping each point on its own would squash the stroke
 * against the edge instead of stopping it there.
 */
export function moveEditTo(edit: Edit, x: number, y: number): Edit {
  if (edit.kind !== "draw") return normaliseEdit({ ...edit, x, y });
  const box = strokeBounds(edit.points);
  const nx = clampNumber(x, 0, Math.max(0, 100 - box.width));
  const ny = clampNumber(y, 0, Math.max(0, 100 - box.height));
  const dx = (nx - box.x) / 100;
  const dy = (ny - box.y) / 100;
  return {
    ...edit,
    x: nx,
    y: ny,
    points: edit.points.map((p) => ({ x: clampFraction(p.x + dx), y: clampFraction(p.y + dy) })),
  };
}

export interface Point {
  x: number;
  y: number;
}

export function rectBetween(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export interface Preview {
  /** Data URL of the rasterised page — JPEG, since pdfjs paints it opaque. */
  url: string;
  /**
   * The page's VISUAL size in points: pdfjs's viewport at scale 1, which has
   * /Rotate applied. It is the same frame `displayedPageSize` gives the engine,
   * so the SVG overlay's viewBox and the stamp's fractions agree by
   * construction rather than by assumption.
   */
  width: number;
  height: number;
  /** The page's own /Rotate, normalised the way the engine normalises it. */
  rotation: 0 | 90 | 180 | 270;
  /** Which page this is of — a late render must not land under another page. */
  page: number;
}

/** A character named so the sentence reads — a bare quoted TAB says nothing. */
export function describeCharacter(character: string): string {
  if (character === "\t") return "a tab";
  const code = character.codePointAt(0) ?? 0;
  if (code < 0x20 || code === 0x7f) {
    return `a control character (U+${code.toString(16).toUpperCase().padStart(4, "0")})`;
  }
  return `"${character}"`;
}

export type PdfjsDocument = Awaited<ReturnType<typeof loadPdfjsDocument>>;

export interface Snapshot {
  edits: Edit[];
  deleted: number[];
}
