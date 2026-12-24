import { describe, it, expect } from "vitest";
import { RESIZE_PRESETS, PERCENTAGE_PRESETS } from "@/lib/tools/image-resize";

describe("RESIZE_PRESETS", () => {
  it("contains expected preset entries", () => {
    expect(RESIZE_PRESETS).toHaveLength(6);
    const labels = RESIZE_PRESETS.map((p) => p.label);
    expect(labels).toContain("Instagram Post (1080\u00d71080)");
    expect(labels).toContain("YouTube Thumbnail (1280\u00d7720)");
    expect(labels).toContain("Twitter Header (1500\u00d7500)");
    expect(labels).toContain("LinkedIn Banner (1584\u00d7396)");
    expect(labels).toContain("Passport Photo (600\u00d7600)");
    expect(labels).toContain("Instagram Story (1080\u00d71920)");
  });

  it("has valid width and height for every preset", () => {
    for (const preset of RESIZE_PRESETS) {
      expect(preset.width).toBeGreaterThan(0);
      expect(preset.height).toBeGreaterThan(0);
    }
  });
});

describe("PERCENTAGE_PRESETS", () => {
  it("contains [25, 50, 75, 150, 200]", () => {
    expect(PERCENTAGE_PRESETS).toEqual([25, 50, 75, 150, 200]);
  });
});
