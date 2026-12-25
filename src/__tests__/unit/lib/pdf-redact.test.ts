import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadPdfjsDocument, encodePageCanvas } = vi.hoisted(() => ({
  loadPdfjsDocument: vi.fn(),
  encodePageCanvas: vi.fn(),
}));
vi.mock("@/lib/tools/pdf-engine", () => ({ loadPdfjsDocument, encodePageCanvas }));

import { boxToPixels, paintBoxes, rasterSize, redactPdf } from "@/lib/tools/pdf-redact";

/*
  jsdom has no canvas, so the pictures themselves are judged in
  e2e/conversion/redact-pdf.spec.ts. What is judged here is everything that must
  REFUSE: a box that would cover nothing, a canvas that did not paint, an output
  that still has text in it.
*/

const file = new File([new Uint8Array(100)], "a.pdf", { type: "application/pdf" });
// Quarters, so the expected pixels are exact in floating point.
const box = { page: 1, x: 0.25, y: 0.25, width: 0.25, height: 0.25 };

function fakeContext(pixel: [number, number, number, number]) {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => pixel[i % 4]),
    }),
  };
}
const canvasWith = (ctx: unknown, width = 100, height = 200) =>
  ({ width, height, getContext: () => ctx }) as unknown as HTMLCanvasElement;

beforeEach(() => vi.clearAllMocks());

describe("raster size", () => {
  it("is the page at the asked resolution, rounded up", () => {
    expect(rasterSize(612, 792, 200)).toEqual({ width: 1700, height: 2200, dpi: 200, reduced: false });
    expect(rasterSize(595.28, 841.89, 150)).toMatchObject({ width: 1241, height: 1754 });
  });
  it("comes down to the canvas limit, and says so", () => {
    expect(rasterSize(3000, 500, 300)).toEqual({ width: 8192, height: 1366, dpi: 196, reduced: true });
  });
});

describe("box to pixels", () => {
  it("rounds outward on every side", () => {
    expect(boxToPixels({ x: 0.101, y: 0.101, width: 0.1, height: 0.1 }, { width: 100, height: 100 })).toEqual({
      left: 10, top: 10, width: 11, height: 11,
    });
  });
  it("stays on the canvas", () => {
    expect(boxToPixels({ x: -1, y: 0.5, width: 3, height: 3 }, { width: 50, height: 40 })).toEqual({
      left: 0, top: 20, width: 50, height: 20,
    });
  });
});

describe("painting", () => {
  it("covers each box and accepts it when it reads back black", () => {
    const ctx = fakeContext([0, 0, 0, 255]);
    paintBoxes(canvasWith(ctx), [box, { ...box, x: 0.5 }], 1);
    expect(ctx.fillRect.mock.calls).toEqual([[25, 50, 25, 50], [50, 50, 25, 50]]);
    expect(ctx).toMatchObject({ globalAlpha: 1, fillStyle: "#000000", globalCompositeOperation: "source-over" });
  });
  it.each([
    ["nearly black", [0, 0, 1, 255]],
    ["see-through", [0, 0, 0, 254]],
    ["not painted at all", [255, 255, 255, 255]],
  ] as const)("stops the run when a box is %s", (_, pixel) => {
    const ctx = fakeContext([...pixel]);
    expect(() => paintBoxes(canvasWith(ctx), [box], 3)).toThrow(/page 3 could not be painted, so no file was made/);
  });
});

describe("what it refuses", () => {
  const source = (numPages: number) => {
    const doc = { numPages, getPage: vi.fn(), loadingTask: { destroy: vi.fn(async () => {}) } };
    loadPdfjsDocument.mockResolvedValue(doc);
    return doc;
  };
  it.each([
    ["no boxes", [], /at least one box/],
    ["a page that does not exist", [{ ...box, page: 3 }], /not on the page/],
    ["a box off the paper", [{ ...box, x: 1 }], /not on the page/],
    ["a box with no area", [{ ...box, width: 0 }], /not on the page/],
    ["a box that is not a number", [{ ...box, y: Number.NaN }], /not on the page/],
    ["one bad box among good ones", [box, { ...box, height: -1 }], /not on the page/],
  ])("%s", async (_, boxes, message) => {
    const doc = source(2);
    await expect(redactPdf(file, { boxes, dpi: 200 }, {})).rejects.toThrow(message);
    expect(doc.getPage).not.toHaveBeenCalled();
    expect(doc.loadingTask.destroy).toHaveBeenCalledTimes(1);
  });

  it("does nothing once cancelled", async () => {
    source(2);
    const controller = new AbortController();
    controller.abort();
    await expect(
      redactPdf(file, { boxes: [box], dpi: 200 }, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(loadPdfjsDocument).not.toHaveBeenCalled();
  });
});

describe("the check on the finished file", () => {
  // A 1×1 JPEG, so pdf-lib has something real to embed.
  const JPEG = Uint8Array.from(
    atob(
      "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=",
    ),
    (c) => c.charCodeAt(0),
  );
  const run = (output: { numPages?: number; text?: unknown[]; annotations?: unknown[] }) => {
    const ctx = {
      ...fakeContext([0, 0, 0, 255]),
      // The white probe pixel, then black boxes.
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (w * h === 1 || i % 4 === 3 ? 255 : 0)),
      }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as null);
    encodePageCanvas.mockResolvedValue({ arrayBuffer: async () => JPEG.slice().buffer });
    const page = {
      pageNumber: 1,
      getViewport: () => ({ width: 300, height: 400 }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      cleanup: vi.fn(),
    };
    loadPdfjsDocument
      .mockResolvedValueOnce({ numPages: 1, getPage: async () => page, loadingTask: { destroy: vi.fn(async () => {}) } })
      .mockResolvedValueOnce({
        numPages: output.numPages ?? 1,
        getPage: async () => ({
          getTextContent: async () => ({ items: output.text ?? [] }),
          getAnnotations: async () => output.annotations ?? [],
          cleanup: vi.fn(),
        }),
        loadingTask: { destroy: vi.fn(async () => {}) },
      });
    return redactPdf(file, { boxes: [box], dpi: 150 }, {});
  };

  it("hands over a file with only pictures in it", async () => {
    await expect(run({})).resolves.toMatchObject({ fileName: "a-redacted.pdf", pageCount: 1 });
  });
  it.each([
    ["text", { text: [{ str: "secret" }] }],
    ["an annotation", { annotations: [{}] }],
    ["the wrong number of pages", { numPages: 2 }],
  ])("discards a file with %s", async (_, output) => {
    await expect(run(output)).rejects.toThrow(/did not pass the redaction check/);
  });
});
