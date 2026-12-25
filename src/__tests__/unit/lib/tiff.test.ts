import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { openTiff } from "@/lib/tools/tiff";
import { packLzw, tiffBytes, type TiffPageSpec } from "./tiff-bytes";

/*
 * Every file here is built from known pixels, so each check is "the numbers
 * that went in came out". utif2, which read all of these before, returned black
 * or noise for most of them and never returned for the old LZW one.
 */

const GREY = { 258: [8], 259: [1], 262: [1], 277: [1] };

async function rgba(page: TiffPageSpec, littleEndian = true): Promise<number[]> {
  const doc = openTiff(tiffBytes([page], littleEndian));
  return Array.from((await doc.page(0)).rgba);
}
const reds = (values: number[]) => values.filter((_, i) => i % 4 === 0);

/** Enough varied bytes to push LZW through every code width and a table reset. */
const noisy = Uint8Array.from({ length: 64 * 300 }, (_, i) => (i * 7 + (i >> 5) * 13 + ((i * i) >> 9)) & 255);

describe("openTiff", () => {
  it.each([true, false])("reads 16-bit grey in either byte order (little-endian: %s)", async (le) => {
    const view = new DataView(new ArrayBuffer(6));
    [0x0000, 0x80ff, 0xffff].forEach((v, i) => view.setUint16(i * 2, v, le));
    const out = await rgba(
      { width: 3, height: 1, tags: { ...GREY, 258: [16] }, blocks: [new Uint8Array(view.buffer)] },
      le,
    );
    expect(reds(out)).toEqual([0, 0x80, 255]);
  });

  it("reads 12-bit samples, two to three bytes", async () => {
    const out = await rgba({
      width: 2,
      height: 1,
      tags: { ...GREY, 258: [12] },
      blocks: [Uint8Array.from([0xff, 0xf8, 0x00])],
    });
    expect(reds(out)).toEqual([255, 128]);
  });

  it("reads 32-bit whole numbers and decimals", async () => {
    const whole = new Uint8Array(Uint32Array.from([0, 0x80000000, 0xffffffff]).buffer);
    expect(reds(await rgba({ width: 3, height: 1, tags: { ...GREY, 258: [32] }, blocks: [whole] }))).toEqual([0, 128, 255]);

    const decimal = { ...GREY, 258: [32], 339: [3] };
    const unit = new Uint8Array(Float32Array.from([0, 0.5, 1]).buffer);
    expect(reds(await rgba({ width: 3, height: 1, tags: decimal, blocks: [unit] }))).toEqual([0, 128, 255]);
    // Heights in metres, not brightness: stretched instead of clipped to white.
    const metres = new Uint8Array(Float32Array.from([0, 500, 1000]).buffer);
    expect(reds(await rgba({ width: 3, height: 1, tags: decimal, blocks: [metres] }))).toEqual([0, 128, 255]);
  });

  it("puts separately stored colour planes back together", async () => {
    const out = await rgba({
      width: 2,
      height: 1,
      tags: { 258: [8, 8, 8], 259: [1], 262: [2], 277: [3], 284: [2] },
      blocks: [Uint8Array.from([10, 11]), Uint8Array.from([20, 21]), Uint8Array.from([30, 31])],
    });
    expect(out).toEqual([10, 20, 30, 255, 11, 21, 31, 255]);
  });

  it("crops tiles that hang over the edge", async () => {
    const tile = (v: number) => new Uint8Array(4).fill(v);
    const out = await rgba({
      width: 3,
      height: 2,
      tags: { ...GREY, 322: [2], 323: [2] },
      blocks: [tile(10), tile(20)],
    });
    expect(reds(out)).toEqual([10, 10, 20, 10, 10, 20]);
  });

  it.each([
    ["the usual", false],
    ["the pre-1990", true],
  ])("unpacks %s kind of LZW", async (_, old) => {
    const packed = packLzw(noisy, old);
    if (old) expect([packed[0], packed[1] & 1]).toEqual([0, 1]); // what marks the old kind
    const out = await rgba({ width: 64, height: 300, tags: { ...GREY, 259: [5] }, blocks: [packed] });
    expect(reds(out)).toEqual(Array.from(noisy));
  });

  it("unpacks deflate with a predictor", async () => {
    const stored = Uint8Array.from(noisy, (v, i) => (i % 64 === 0 ? v : v - noisy[i - 1]));
    const out = await rgba({
      width: 64,
      height: 300,
      tags: { ...GREY, 259: [8], 317: [2] },
      blocks: [new Uint8Array(deflateSync(stored))],
    });
    expect(reds(out)).toEqual(Array.from(noisy));
  });

  it("unpacks PackBits runs and literals", async () => {
    const out = await rgba({
      width: 6,
      height: 1,
      tags: { ...GREY, 259: [32773] },
      blocks: [Uint8Array.from([0xfd, 9, 1, 5, 6])],
    });
    expect(reds(out)).toEqual([9, 9, 9, 9, 5, 6]);
  });

  it("keeps real alpha and ignores a fourth channel that says it is not alpha", async () => {
    const page = (extra?: number[]): TiffPageSpec => ({
      width: 1,
      height: 1,
      tags: { 258: [8, 8, 8, 8], 259: [1], 262: [2], 277: [4], ...(extra && { 338: extra }) } as Record<number, number[]>,
      blocks: [Uint8Array.from([50, 60, 70, 128])],
    });
    expect(await rgba(page([2]))).toEqual([50, 60, 70, 128]);
    expect(await rgba(page())).toEqual([50, 60, 70, 128]);
    expect(await rgba(page([0]))).toEqual([50, 60, 70, 255]);
    // Stored already multiplied by its alpha; canvas pixels are not.
    expect(await rgba(page([1]))).toEqual([100, 120, 139, 128]);
  });

  it("reads palette, inverted, CMYK and Lab colour", async () => {
    const map = [0, 65535, 0, 0, 0, 0, 32768, 0, 0, 0, 0, 65535].slice(0, 12);
    expect(
      await rgba({ width: 2, height: 1, tags: { 258: [2], 259: [1], 262: [3], 277: [1], 320: map }, blocks: [Uint8Array.from([0b01100000])] }),
    ).toEqual([255, 0, 0, 255, 0, 128, 0, 255]);
    expect(reds(await rgba({ width: 2, height: 1, tags: { ...GREY, 262: [0] }, blocks: [Uint8Array.from([0, 200])] }))).toEqual([255, 55]);
    expect(
      await rgba({ width: 1, height: 1, tags: { 258: [8, 8, 8, 8], 259: [1], 262: [5], 277: [4] }, blocks: [Uint8Array.from([0, 255, 255, 0])] }),
    ).toEqual([255, 0, 0, 255]);
    const [r, g, b] = await rgba({ width: 1, height: 1, tags: { 258: [8, 8, 8], 259: [1], 262: [8], 277: [3] }, blocks: [Uint8Array.from([255, 0, 0])] });
    for (const c of [r, g, b]) expect(c).toBeGreaterThan(250);
  });

  it("turns the picture the way its orientation tag says", async () => {
    // 1 2 3        orientation 6 = "rotate 90° clockwise to view":  4 1
    // 4 5 6                                                         5 2
    //                                                               6 3
    const doc = openTiff(
      tiffBytes([{ width: 3, height: 2, tags: { ...GREY, 274: [6] }, blocks: [Uint8Array.from([1, 2, 3, 4, 5, 6])] }]),
    );
    const page = await doc.page(0);
    expect([page.width, page.height]).toEqual([2, 3]);
    expect(reds(Array.from(page.rgba))).toEqual([4, 1, 5, 2, 6, 3]);
  });

  it("counts pages without decoding them", async () => {
    const page = (v: number): TiffPageSpec => ({ width: 1, height: 1, tags: GREY, blocks: [Uint8Array.of(v)] });
    const doc = openTiff(tiffBytes([page(1), page(2), page(3)]));
    expect(doc.pageCount).toBe(3);
    expect((await doc.page(2)).rgba[0]).toBe(3);
  });

  it("refuses what it cannot read, and says why", async () => {
    const page = (tags: Record<number, number[]>, width = 1): TiffPageSpec => ({
      width,
      height: 1,
      tags: { ...GREY, ...tags },
      blocks: [Uint8Array.of(0)],
    });
    await expect(rgba(page({ 259: [50000] }))).rejects.toThrow(/Zstandard compression/);
    await expect(rgba(page({}, 70_000))).rejects.toThrow(/more than a browser can draw/);
    await expect(rgba(page({ 262: [32845] }))).rejects.toThrow(/colour model/);
    expect(() => openTiff(new TextEncoder().encode("not a tiff at all").buffer as ArrayBuffer)).toThrow("Could not decode TIFF file");
  });

  it("keeps the readable part of a file that was cut off", async () => {
    const packed = packLzw(noisy);
    const out = reds(
      await rgba({ width: 64, height: 300, tags: { ...GREY, 259: [5] }, blocks: [packed.subarray(0, packed.length >> 1)] }),
    );
    expect(out.slice(0, 2000)).toEqual(Array.from(noisy.subarray(0, 2000)));
    expect(out).toHaveLength(noisy.length);
  });
});
