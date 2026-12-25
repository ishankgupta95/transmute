import { describe, expect, it } from "vitest";
import { alignPages, comparePictures, comparisonAsText } from "@/lib/tools/pdf-compare";

const page = (topic: string) => `${topic} chapter about ${topic} and the ${topic} rules that ${topic} readers need`;
const [a, b, c, d] = ["apples", "bridges", "candles", "dragons"].map(page);

describe("matching pages up", () => {
  it("pairs equal documents one to one", () => {
    expect(alignPages([a, b, c], [a, b, c])).toEqual([[0, 0], [1, 1], [2, 2]]);
  });
  it("sees one added page, not every later page changed", () => {
    expect(alignPages([a, b, c], [a, d, b, c])).toEqual([[0, 0], [null, 1], [1, 2], [2, 3]]);
  });
  it("sees one removed page", () => {
    expect(alignPages([a, b, c], [a, c])).toEqual([[0, 0], [1, null], [2, 1]]);
  });
  it("still pairs a page whose wording was edited", () => {
    expect(alignPages([a, b], [a, `${b} soon`])).toEqual([[0, 0], [1, 1]]);
  });
  it("pairs scans, which have no words, in order", () => {
    expect(alignPages(["", ""], ["", ""])).toEqual([[0, 0], [1, 1]]);
  });
});

describe("comparing two drawings", () => {
  const picture = (paint: (x: number, y: number) => [number, number, number]) => {
    const data = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([...paint(i % 64, Math.floor(i / 64)), 255], i * 4);
    return { data, width: 64, height: 64 };
  };
  const inBox = (x: number, y: number) => x >= 16 && x < 48 && y >= 16 && y < 32;
  const blank = picture(() => [255, 255, 255]);
  const block = (rgb: [number, number, number]) => picture((x, y) => (inBox(x, y) ? rgb : [255, 255, 255]));

  it("finds nothing between two copies", () => {
    expect(comparePictures(block([200, 0, 0]), block([200, 0, 0])).cells).toEqual([]);
  });
  it("marks exactly the cells that changed", () => {
    expect(comparePictures(blank, block([0, 0, 0])).cells).toHaveLength(8);
  });
  it("sees a colored block turn into gray of the same lightness", () => {
    expect(comparePictures(block([89, 89, 161]), block([98, 98, 98])).cells).toHaveLength(8);
  });
  it("sees a pale highlight", () => {
    expect(comparePictures(blank, block([255, 255, 224])).cells).toHaveLength(8);
  });
  it("ignores smoothing that leaves the average where it was", () => {
    const noisy = picture((x, y) => ((x + y) % 2 ? [235, 235, 235] : [245, 245, 245]));
    const other = picture((x, y) => ((x + y) % 2 ? [245, 245, 245] : [235, 235, 235]));
    expect(comparePictures(noisy, other).cells).toEqual([]);
  });
});

it("writes down which words changed, on which page", async () => {
  const text = await comparisonAsText(["old.pdf", "new.pdf"], {
    pairs: [
      { left: 1, right: 1, textChanged: false, changedArea: 0 },
      { left: null, right: 2, textChanged: true, changedArea: 1 },
      { left: 2, right: 3, textChanged: true, changedArea: 0.1 },
      { left: 3, right: 4, textChanged: false, changedArea: 0.2 },
    ],
    leftText: ["same", "due on the first day", "logo"],
    rightText: ["same", "brand new", "due on the second day", "logo"],
  });
  expect(text.split("\n")).toEqual([
    "old.pdf → new.pdf",
    "",
    "Page 1 same",
    "Page 2 added",
    "Page 2 → 3 changed",
    "  - first",
    "  + second",
    "Page 3 → 4 changed",
    "  Looks different, with the same words.",
    "",
  ]);
});
