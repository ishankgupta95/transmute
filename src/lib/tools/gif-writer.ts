import { GIFEncoder, applyPalette, quantize } from "gifenc";

/**
 * Writing an animated GIF from RGBA frames, see-through areas included.
 *
 * GIF has no alpha channel: a frame can only name ONE palette entry as "leave
 * this pixel empty", and gifenc writes that only when told which entry it is.
 * Its quantiser drops alpha, so without this an empty area — stored as
 * transparent black — comes out as solid black.
 */

/** A pixel is either there or not in a GIF, so soft edges are cut at half. */
const OPAQUE_FROM = 128;

type Palette = ReturnType<typeof quantize>;

interface EncodedFrame {
  readonly index: Uint8Array;
  readonly palette: Palette;
  /** The palette entry that means "empty", or null for a solid frame. */
  readonly emptyIndex: number | null;
  readonly delay: number;
}

/** Choose a palette per frame: one for the whole animation bands badly. */
function encodeFrame(rgba: Uint8ClampedArray, delay: number): EncodedFrame {
  const pixels = rgba.length / 4;
  let solid = 0;
  for (let i = 0; i < pixels; i += 1) if (rgba[i * 4 + 3] >= OPAQUE_FROM) solid += 1;

  if (solid === pixels) {
    const palette = quantize(rgba, 256);
    return { index: applyPalette(rgba, palette), palette, emptyIndex: null, delay };
  }
  if (solid === 0) {
    return { index: new Uint8Array(pixels), palette: [[0, 0, 0]], emptyIndex: 0, delay };
  }

  // Only the visible pixels get a say in the palette, and one of the 256
  // entries is kept back for "empty".
  const visible = new Uint8ClampedArray(solid * 4);
  let at = 0;
  for (let p = 0; p < rgba.length; p += 4) {
    if (rgba[p + 3] < OPAQUE_FROM) continue;
    visible[at] = rgba[p];
    visible[at + 1] = rgba[p + 1];
    visible[at + 2] = rgba[p + 2];
    visible[at + 3] = 255;
    at += 4;
  }
  const colours = quantize(visible, 255);
  const index = applyPalette(rgba, colours);
  const emptyIndex = colours.length;
  for (let i = 0; i < pixels; i += 1) if (rgba[i * 4 + 3] < OPAQUE_FROM) index[i] = emptyIndex;
  return { index, palette: [...colours, [0, 0, 0]], emptyIndex, delay };
}

export function createGifWriter(width: number, height: number) {
  const encoder = GIFEncoder();
  let held: EncodedFrame | null = null;
  let firstHasGaps = false;
  let count = 0;

  /*
    A frame says what happens to the screen AFTER it, so it can only be written
    once the next one is known: if that one has gaps, this one must be cleared
    first or it shows through them. Animations with no gaps are written exactly
    as they always were.
  */
  const write = (frame: EncodedFrame, nextHasGaps: boolean) => {
    const hasGaps = frame.emptyIndex !== null;
    encoder.writeFrame(frame.index, width, height, {
      palette: frame.palette,
      delay: frame.delay,
      ...(hasGaps ? { transparent: true, transparentIndex: frame.emptyIndex! } : {}),
      ...(hasGaps || nextHasGaps ? { dispose: 2 } : {}),
    });
  };

  return {
    add(rgba: Uint8ClampedArray, delay: number): void {
      const frame = encodeFrame(rgba, delay);
      if (held) write(held, frame.emptyIndex !== null);
      if (count === 0) firstHasGaps = frame.emptyIndex !== null;
      held = frame;
      count += 1;
    },
    /** The last frame is followed by the first again when the animation loops. */
    finish(): Blob {
      if (held) write(held, firstHasGaps);
      held = null;
      encoder.finish();
      return new Blob([encoder.bytes() as BlobPart], { type: "image/gif" });
    },
  };
}
