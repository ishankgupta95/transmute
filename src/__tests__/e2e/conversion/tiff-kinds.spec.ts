import { test, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { captureDownload, downloadAffordance, primaryAction, toolError, uploadFixture } from "./support";
import { regionMeanInPage } from "./fidelity";
import { packLzw, tiffBytes, type TiffPageSpec } from "../../unit/lib/tiff-bytes";

/**
 * TIFFs as print shops, scanners and scientific tools write them, through the
 * built worker. Each used to come out black, as noise, or not at all.
 *
 * All are 64 × 48: left half red-ish, right half blue-ish.
 */
const W = 64;
const H = 48;

const samples = (left: number[], right: number[]) =>
  Array.from({ length: H }, () => Array.from({ length: W }, (_, x) => (x < W / 2 ? left : right)).flat()).flat();

function floats(values: number[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return new Uint8Array(view.buffer);
}

const page = (tags: Record<number, number[]>, blocks: Uint8Array[]): TiffPageSpec => ({ width: W, height: H, tags, blocks });
const RGB = { 262: [2], 277: [3], 278: [H] };
const red = [220, 30, 30];
const blue = [20, 40, 200];

const KINDS: { name: string; spec: TiffPageSpec; left: number[]; right: number[] }[] = [
  {
    name: "CMYK",
    spec: page({ 258: [8, 8, 8, 8], 259: [1], 262: [5], 277: [4], 278: [H] }, [
      Uint8Array.from(samples([0, 255, 255, 0], [255, 255, 0, 0])),
    ]),
    left: [255, 0, 0],
    right: [0, 0, 255],
  },
  {
    name: "32-bit decimal",
    spec: page({ ...RGB, 258: [32, 32, 32], 259: [1], 339: [3, 3, 3] }, [floats(samples([1, 0, 0], [0, 0, 1]))]),
    left: [255, 0, 0],
    right: [0, 0, 255],
  },
  {
    name: "pre-1990 LZW",
    spec: page({ ...RGB, 258: [8, 8, 8], 259: [5] }, [packLzw(Uint8Array.from(samples(red, blue)), true)]),
    left: red,
    right: blue,
  },
  {
    name: "separate colour planes",
    spec: page(
      { ...RGB, 258: [8, 8, 8], 259: [1], 284: [2] },
      [0, 1, 2].map((c) => Uint8Array.from(samples([red[c]], [blue[c]]))),
    ),
    left: red,
    right: blue,
  },
];

async function toPng(p: Page, name: string, spec: TiffPageSpec): Promise<Buffer> {
  await p.goto("/tiff-to-png");
  await uploadFixture(p, { name, mimeType: "image/tiff", buffer: Buffer.from(tiffBytes([spec])) });
  await primaryAction(p, /^Convert/).click();
  const dl = downloadAffordance(p);
  await expect(dl, `convert failed: ${await toolError(p)}`).toBeVisible({ timeout: 60_000 });
  return (await captureDownload(p, dl)).bytes;
}

for (const { name, spec, left, right } of KINDS) {
  test(`tiff-to-png reads a ${name} TIFF`, async ({ page: p }) => {
    const bytes = await toPng(p, "scan.tiff", spec);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([W, H]);
    for (const [side, want, x0] of [["left", left, 0.05], ["right", right, 0.55]] as const) {
      const got = await regionMeanInPage(p, { bytes, mime: "image/png" }, { x0, x1: x0 + 0.4, y0: 0.1, y1: 0.9 });
      [got.r, got.g, got.b].forEach((v, i) => expect(Math.abs(v - want[i]), `${side} ${"rgb"[i]} ${v}`).toBeLessThan(6));
    }
  });
}

test("a TIFF this site cannot read is refused in words, not converted to a black picture", async ({ page: p }) => {
  await p.goto("/tiff-to-png");
  const spec = page({ ...RGB, 258: [8, 8, 8], 259: [50000] }, [new Uint8Array(100)]);
  await uploadFixture(p, { name: "z.tiff", mimeType: "image/tiff", buffer: Buffer.from(tiffBytes([spec])) });
  await primaryAction(p, /^Convert/).click();
  await expect(p.locator("[data-tool-surface]").getByText(/Zstandard/).first()).toBeVisible({ timeout: 30_000 });
});
