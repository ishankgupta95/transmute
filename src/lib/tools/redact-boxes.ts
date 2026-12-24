/**
 * The boxes a user draws on /redact-pdf, and the arithmetic of moving them.
 *
 * Kept apart from `pdf-redact.ts` so the page can import it up front without
 * pulling pdf-lib (705 KB) in behind it.
 */

/** One cover, as fractions of the page AS DISPLAYED, from its top-left corner. */
export interface RedactBox {
  /** 1-based, as the page picker shows it. */
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const REDACT_DPIS = [150, 200, 300] as const;
export type RedactDpi = (typeof REDACT_DPIS)[number];
export const DEFAULT_REDACT_DPI: RedactDpi = 200;

export interface PagePoint {
  x: number;
  y: number;
}

export type BoxCorner = "nw" | "ne" | "sw" | "se";
export const BOX_CORNERS: readonly BoxCorner[] = ["nw", "ne", "sw", "se"];

/** Small enough for a line of fine print, big enough to see and grab. */
export const MIN_BOX_SIDE = 0.004;
/** A press that moved less than this in both directions was a click. */
const CLICK_SLOP = 0.008;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const finite = (v: number) => (Number.isFinite(v) ? v : 0);

/** Keep a box on its page and big enough to see. Size wins over position. */
export function clampBox<T extends RedactBox>(box: T): T {
  const width = clamp(finite(box.width), MIN_BOX_SIDE, 1);
  const height = clamp(finite(box.height), MIN_BOX_SIDE, 1);
  return {
    ...box,
    width,
    height,
    x: clamp(finite(box.x), 0, 1 - width),
    y: clamp(finite(box.y), 0, 1 - height),
  };
}

/** The rectangle between two points, dragged in any direction, cut to the page. */
export function boxBetween(page: number, a: PagePoint, b: PagePoint): RedactBox {
  const left = clamp(Math.min(a.x, b.x), 0, 1);
  const top = clamp(Math.min(a.y, b.y), 0, 1);
  return clampBox({
    page,
    x: left,
    y: top,
    width: clamp(Math.max(a.x, b.x), 0, 1) - left,
    height: clamp(Math.max(a.y, b.y), 0, 1) - top,
  });
}

export function isClick(a: PagePoint, b: PagePoint): boolean {
  return Math.abs(a.x - b.x) < CLICK_SLOP && Math.abs(a.y - b.y) < CLICK_SLOP;
}

export function moveBox<T extends RedactBox>(box: T, dx: number, dy: number): T {
  return clampBox({ ...box, x: box.x + dx, y: box.y + dy });
}

/** Drag one corner to `to`; the opposite corner stays where it is. */
export function dragCorner<T extends RedactBox>(box: T, corner: BoxCorner, to: PagePoint): T {
  const fixed = {
    x: corner.endsWith("w") ? box.x + box.width : box.x,
    y: corner.startsWith("n") ? box.y + box.height : box.y,
  };
  return { ...box, ...boxBetween(box.page, fixed, to) };
}

/** Grow or shrink from the bottom-right corner, for the keyboard. */
export function growBox<T extends RedactBox>(box: T, dw: number, dh: number): T {
  return clampBox({
    ...box,
    width: clamp(box.width + dw, MIN_BOX_SIDE, 1 - box.x),
    height: clamp(box.height + dh, MIN_BOX_SIDE, 1 - box.y),
  });
}
