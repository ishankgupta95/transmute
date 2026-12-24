import { describe, expect, it } from "vitest";
import {
  boxBetween,
  clampBox,
  dragCorner,
  growBox,
  isClick,
  MIN_BOX_SIDE,
  moveBox,
} from "@/lib/tools/redact-boxes";

const box = { page: 2, x: 0.2, y: 0.3, width: 0.4, height: 0.1 };

describe("redact boxes", () => {
  it("makes the same box whichever way it is dragged", () => {
    const wanted = boxBetween(1, { x: 0.1, y: 0.2 }, { x: 0.5, y: 0.6 });
    expect(boxBetween(1, { x: 0.5, y: 0.6 }, { x: 0.1, y: 0.2 })).toEqual(wanted);
    expect(boxBetween(1, { x: 0.5, y: 0.2 }, { x: 0.1, y: 0.6 })).toEqual(wanted);
  });

  it("cuts a drag that leaves the page at the page edge", () => {
    const b = boxBetween(1, { x: 0.8, y: 0.9 }, { x: 1.7, y: 4 });
    expect(b.x).toBeCloseTo(0.8);
    expect(b.x + b.width).toBeCloseTo(1);
    expect(b.y + b.height).toBeCloseTo(1);
  });

  it("moves without changing size, and stops at the edges", () => {
    expect(moveBox(box, 5, -5)).toMatchObject({ page: 2, x: 0.6, y: 0, width: 0.4, height: 0.1 });
  });

  it("keeps the opposite corner still while one is dragged, even past it", () => {
    const grown = dragCorner(box, "nw", { x: 0.1, y: 0.1 });
    expect(grown.x + grown.width).toBeCloseTo(0.6);
    expect(grown.y + grown.height).toBeCloseTo(0.4);
    const flipped = dragCorner(box, "se", { x: 0.1, y: 0.1 });
    expect(flipped).toMatchObject({ x: 0.1, y: 0.1 });
    expect(flipped.x + flipped.width).toBeCloseTo(0.2);
  });

  it("grows from the bottom-right corner and never past the page or below the minimum", () => {
    const wide = growBox(box, 5, 0);
    expect(wide.x).toBeCloseTo(0.2);
    expect(wide.x + wide.width).toBeCloseTo(1);
    expect(growBox(box, -5, -5)).toMatchObject({ x: 0.2, y: 0.3, width: MIN_BOX_SIDE, height: MIN_BOX_SIDE });
  });

  it("never yields a box with no area or a number that is not one", () => {
    const b = clampBox({ page: 1, x: Number.NaN, y: 2, width: 0, height: Infinity });
    expect(Object.values(b).every(Number.isFinite)).toBe(true);
    expect(b.width).toBeGreaterThan(0);
    expect(b.height).toBeGreaterThan(0);
  });

  it("tells a click from a thin drag", () => {
    expect(isClick({ x: 0.5, y: 0.5 }, { x: 0.503, y: 0.5 })).toBe(true);
    expect(isClick({ x: 0.5, y: 0.5 }, { x: 0.7, y: 0.5 })).toBe(false);
  });
});
