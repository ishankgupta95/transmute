import { describe, expect, it } from "vitest";
import { planCollage, type CollageOptions } from "@/lib/tools/image-collage";

const base: CollageOptions = { layout: "row", columns: 2, gap: 0, edge: false, background: null, maxSide: 8192 };
const wide = { width: 400, height: 200 };
const tall = { width: 100, height: 300 };

describe("planning a combined picture", () => {
  it("gives a row one height and cuts nothing", () => {
    const plan = planCollage([wide, tall], base);
    expect(plan).toMatchObject({ width: 700, height: 300 });
    expect(plan.places.map((p) => [p.x, p.width, p.height])).toEqual([[0, 600, 300], [600, 100, 300]]);
    expect(plan.places[0]).toMatchObject({ sx: 0, sy: 0, sw: 400, sh: 200 });
  });

  it("gives a column one width", () => {
    const plan = planCollage([wide, tall], { ...base, layout: "column" });
    expect(plan).toMatchObject({ width: 400, height: 1400 });
  });

  it("makes grid cells equal and trims both sides evenly", () => {
    const plan = planCollage([wide, wide, wide, tall], { ...base, layout: "grid" });
    expect(new Set(plan.places.map((p) => `${p.width}x${p.height}`)).size).toBe(1);
    const cut = plan.places[3];
    expect(cut.sw).toBe(100);
    expect(cut.sy).toBeCloseTo((300 - cut.sh) / 2);
    expect(cut.sw / cut.sh).toBeCloseTo(cut.width / cut.height);
  });

  it("counts the gap between, and around when asked", () => {
    expect(planCollage([wide, wide], { ...base, gap: 10 })).toMatchObject({ width: 810, height: 200 });
    expect(planCollage([wide, wide], { ...base, gap: 10, edge: true })).toMatchObject({ width: 830, height: 220 });
  });

  it.each(["row", "column", "grid"] as const)("fits a %s inside the longest side, with no hairline gaps", (layout) => {
    const sizes = Array.from({ length: 7 }, (_, i) => ({ width: 3001 + i * 97, height: 1999 + i * 53 }));
    const plan = planCollage(sizes, { ...base, layout, columns: 3, maxSide: 2048 });
    expect(Math.max(plan.width, plan.height)).toBeLessThanOrEqual(2049);
    if (layout !== "row") return;
    for (let i = 1; i < 7; i++) expect(plan.places[i].x).toBe(plan.places[i - 1].x + plan.places[i - 1].width);
  });

  it("explains when the gaps leave no room", () => {
    const many = Array.from({ length: 50 }, () => wide);
    expect(() => planCollage(many, { ...base, gap: 200, maxSide: 2048 })).toThrow(/leave no room/);
  });
});
