/**
 * Reads TIFF pictures into RGBA.
 *
 * utif2 did all of this until 2026-12-24. Measured against macOS on 65 sample
 * files, it drew 12-bit, 32-bit, float and separate-plane pictures as black or
 * noise without an error, and hung the page on an old kind of LZW. It still
 * does the work for fax and JPEG pages, which it reads correctly.
 *
 * Whatever this cannot read is refused with a reason. A black picture that
 * claims to be the user's scan is the one outcome this must never have.
 *
 * DOM-free: it runs in workers/raster.worker.ts.
 */

export interface TiffPage {
  rgba: Uint8Array;
  width: number;
  height: number;
}

export interface TiffDocument {
  pageCount: number;
  /**
   * Pages are decoded one at a time, on demand: scan and fax TIFFs run to
   * hundreds of pages, and all of them as RGBA would run a phone out of memory.
   */
  page(index: number): Promise<TiffPage>;
}

type Tags = Map<number, number[]>;

const TAG = {
  width: 256,
  height: 257,
  bits: 258,
  compression: 259,
  photometric: 262,
  fillOrder: 266,
  stripOffsets: 273,
  orientation: 274,
  samples: 277,
  rowsPerStrip: 278,
  stripBytes: 279,
  planar: 284,
  predictor: 317,
  colorMap: 320,
  tileWidth: 322,
  tileHeight: 323,
  tileOffsets: 324,
  tileBytes: 325,
  extraSamples: 338,
  sampleFormat: 339,
  subsampling: 530,
} as const;

/** Fax and both JPEG kinds: utif2 has the decoders and they check out. */
const LIBRARY_COMPRESSIONS = new Set([2, 3, 4, 6, 7]);

const COMPRESSION_NAMES: Record<number, string> = {
  34676: "LogLuv",
  34677: "LogLuv",
  34712: "JPEG 2000",
  34887: "LERC",
  34925: "LZMA",
  34926: "Zstandard",
  50000: "Zstandard",
  50001: "WebP",
  50002: "JPEG XL",
};

/** The largest canvas Chromium draws; a bigger picture fails later as "size zero". */
const MAX_SIDE = 65_535;
const MAX_PIXELS = 268_435_456;

const notTiff = () => new Error("Could not decode TIFF file");

interface Directory {
  tags: Tags;
}

/** Every page's tags. Handles both byte orders and BigTIFF. */
function readDirectories(view: DataView): { littleEndian: boolean; pages: Directory[] } {
  if (view.byteLength < 8) throw notTiff();
  const mark = view.getUint16(0);
  if (mark !== 0x4949 && mark !== 0x4d4d) throw notTiff();
  const le = mark === 0x4949;
  const version = view.getUint16(2, le);
  if (version !== 42 && version !== 43) throw notTiff();
  const big = version === 43;
  const offsetAt = (at: number) => (big ? Number(view.getBigUint64(at, le)) : view.getUint32(at, le));

  const SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 6: 1, 7: 1, 8: 2, 9: 4, 13: 4, 16: 8, 17: 8, 18: 8 };
  const read = (type: number, at: number): number => {
    switch (type) {
      case 3:
        return view.getUint16(at, le);
      case 4:
      case 13:
        return view.getUint32(at, le);
      case 6:
        return view.getInt8(at);
      case 8:
        return view.getInt16(at, le);
      case 9:
        return view.getInt32(at, le);
      case 16:
      case 17:
      case 18:
        return Number(view.getBigUint64(at, le));
      default:
        return view.getUint8(at);
    }
  };

  const pages: Directory[] = [];
  const seen = new Set<number>();
  const inline = big ? 8 : 4;
  let at = offsetAt(big ? 8 : 4);
  while (at !== 0 && at + 2 <= view.byteLength && !seen.has(at)) {
    seen.add(at);
    const count = big ? Number(view.getBigUint64(at, le)) : view.getUint16(at, le);
    const start = at + (big ? 8 : 2);
    const entry = big ? 20 : 12;
    const end = start + count * entry;
    if (end > view.byteLength) break;
    const tags: Tags = new Map();
    for (let i = 0; i < count; i++) {
      const e = start + i * entry;
      const type = view.getUint16(e + 2, le);
      const n = big ? Number(view.getBigUint64(e + 4, le)) : view.getUint32(e + 4, le);
      const size = SIZES[type];
      if (!size) continue; // rationals, floats: nothing here needs one
      const valueField = e + (big ? 12 : 8);
      const from = n * size <= inline ? valueField : offsetAt(valueField);
      if (from + n * size > view.byteLength) continue;
      const values = new Array<number>(n);
      for (let k = 0; k < n; k++) values[k] = read(type, from + k * size);
      tags.set(view.getUint16(e, le), values);
    }
    // Only a page with a size is a picture; some files chain metadata here.
    if (tags.has(TAG.width) && tags.has(TAG.height)) pages.push({ tags });
    at = end + inline <= view.byteLength ? offsetAt(end) : 0;
  }
  if (pages.length === 0) throw notTiff();
  return { littleEndian: le, pages };
}

function unpackBits(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let o = 0;
  let i = 0;
  while (i < src.length && o < size) {
    const n = (src[i++] << 24) >> 24;
    if (n >= 0) {
      const run = Math.min(n + 1, size - o, src.length - i);
      out.set(src.subarray(i, i + run), o);
      i += n + 1;
      o += run;
    } else if (n !== -128) {
      out.fill(src[i++], o, Math.min(size, o + 1 - n));
      o += 1 - n;
    }
  }
  return out;
}

/**
 * TIFF's LZW. Files from before 1990 pack their codes from the low bit up and
 * widen them one code later; libtiff tells them apart by the first two bytes.
 */
function unpackLzw(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const old = src.length > 1 && src[0] === 0 && (src[1] & 1) === 1;
  const early = old ? 0 : 1;
  // Entry `c` is `lengths[c]` bytes of output starting at `starts[c]`.
  const starts = new Uint32Array(4097);
  const lengths = new Uint32Array(4097);
  let next = 258;
  let width = 9;
  let buffer = 0;
  let held = 0;
  let i = 0;
  let o = 0;
  let previousStart = -1;
  let previousLength = 0;

  while (o < size) {
    while (held < width && i < src.length) {
      buffer = old ? buffer | (src[i++] << held) : ((buffer << 8) | src[i++]) & 0xffffff;
      held += 8;
    }
    if (held < width) break;
    const code = old ? buffer & ((1 << width) - 1) : (buffer >> (held - width)) & ((1 << width) - 1);
    if (old) buffer >>>= width;
    held -= width;

    if (code === 257) break;
    if (code === 256) {
      next = 258;
      width = 9;
      previousStart = -1;
      continue;
    }
    const start = o;
    if (code < 256) {
      out[o++] = code;
    } else if (code < next) {
      const from = starts[code];
      const n = Math.min(lengths[code], size - o);
      for (let k = 0; k < n; k++) out[o++] = out[from + k];
    } else {
      if (previousStart < 0 || code > next) break; // damaged: keep what was read
      const n = Math.min(previousLength + 1, size - o);
      for (let k = 0; k < n; k++) out[o++] = out[previousStart + k];
    }
    if (previousStart >= 0 && next < 4096) {
      // The previous string plus this one's first byte, which already sit
      // side by side in the output.
      starts[next] = previousStart;
      lengths[next] = previousLength + 1;
      next++;
    }
    previousStart = start;
    previousLength = o - start;
    if (next + early >= 1 << width && width < 12) width++;
  }
  return out;
}

/** Deflate through the platform. A cut-off stream keeps what came before the cut. */
async function unpackDeflate(src: Uint8Array, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let o = 0;
  const reader = new Blob([src as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  try {
    while (o < size) {
      const { done, value } = await reader.read();
      if (done) break;
      out.set(value.subarray(0, size - o), o);
      o += value.length;
    }
  } catch {
    if (o === 0) throw notTiff();
  }
  void reader.cancel().catch(() => {});
  return out;
}

const REVERSED = Uint8Array.from({ length: 256 }, (_, b) => {
  let r = 0;
  for (let i = 0; i < 8; i++) if (b & (1 << i)) r |= 128 >> i;
  return r;
});

/** Undo the "store the difference from the pixel on the left" step, in place. */
function undoPredictor(
  bytes: Uint8Array,
  predictor: number,
  rowBytes: number,
  channels: number,
  bits: number,
  le: boolean,
): void {
  const rows = Math.floor(bytes.length / rowBytes);
  if (predictor === 2) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let y = 0; y < rows; y++) {
      const row = y * rowBytes;
      if (bits === 8) {
        for (let x = channels; x < rowBytes; x++) bytes[row + x] += bytes[row + x - channels];
      } else if (bits === 16) {
        for (let x = channels * 2; x + 1 < rowBytes; x += 2)
          view.setUint16(row + x, view.getUint16(row + x, le) + view.getUint16(row + x - channels * 2, le), le);
      } else if (bits === 32) {
        for (let x = channels * 4; x + 3 < rowBytes; x += 4)
          view.setUint32(row + x, view.getUint32(row + x, le) + view.getUint32(row + x - channels * 4, le), le);
      } else if (bits === 64) {
        for (let x = channels * 8; x + 7 < rowBytes; x += 8)
          view.setBigUint64(row + x, view.getBigUint64(row + x, le) + view.getBigUint64(row + x - channels * 8, le), le);
      } else {
        // 12-bit and friends: difference the unpacked values, repack.
        const n = Math.floor((rowBytes * 8) / bits);
        const line = bytes.subarray(row, row + rowBytes);
        const values = new Uint32Array(n);
        for (let k = 0; k < n; k++) values[k] = readBits(line, k * bits, bits);
        line.fill(0);
        for (let k = 0; k < n; k++) {
          if (k >= channels) values[k] = (values[k] + values[k - channels]) & (2 ** bits - 1);
          for (let b = 0; b < bits; b++) {
            const at = k * bits + b;
            if ((values[k] >> (bits - 1 - b)) & 1) line[at >> 3] |= 128 >> (at & 7);
          }
        }
      }
    }
    return;
  }
  // 3: floats, split into byte planes (most significant first), then differenced.
  const size = bits / 8;
  const n = Math.floor(rowBytes / size);
  const plane = new Uint8Array(rowBytes);
  for (let y = 0; y < rows; y++) {
    const line = bytes.subarray(y * rowBytes, (y + 1) * rowBytes);
    for (let x = channels; x < rowBytes; x++) line[x] += line[x - channels];
    plane.set(line);
    for (let k = 0; k < n; k++)
      for (let b = 0; b < size; b++) line[k * size + (le ? size - 1 - b : b)] = plane[b * n + k];
  }
}

function readBits(bytes: Uint8Array, at: number, bits: number): number {
  let value = 0;
  let left = bits;
  while (left > 0) {
    const free = 8 - (at & 7);
    const take = Math.min(free, left);
    value = value * 2 ** take + (((bytes[at >> 3] ?? 0) >> (free - take)) & ((1 << take) - 1));
    at += take;
    left -= take;
  }
  return value;
}

function halfToNumber(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exponent = (h >> 10) & 31;
  const fraction = h & 1023;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/** Samples of one decoded block: `at(row, index)` for the index-th value in a row. */
interface SampleReader {
  float: boolean;
  /** 0–255, or a raw palette index, or the float itself. */
  read(bytes: Uint8Array, rowStart: number, index: number): number;
}

function sampleReader(bits: number, float: boolean, raw: boolean, le: boolean): SampleReader {
  if (float) {
    if (bits !== 16 && bits !== 24 && bits !== 32 && bits !== 64) {
      throw new Error(`This TIFF stores ${bits}-bit decimal values, which this tool cannot read.`);
    }
    const scratch = new DataView(new ArrayBuffer(8));
    const size = bits / 8;
    return {
      float,
      read(bytes, rowStart, index) {
        const at = rowStart + index * size;
        for (let b = 0; b < size; b++) scratch.setUint8(b, bytes[le ? at + size - 1 - b : at + b]);
        if (bits === 32) return scratch.getFloat32(0);
        if (bits === 64) return scratch.getFloat64(0);
        if (bits === 16) return halfToNumber(scratch.getUint16(0));
        const v = (scratch.getUint16(0) << 8) | scratch.getUint8(2);
        const exponent = (v >> 16) & 127;
        if (exponent === 0) return 0;
        return (v & 0x800000 ? -1 : 1) * (1 + (v & 0xffff) / 65536) * 2 ** (exponent - 63);
      },
    };
  }
  if (bits === 8) return { float, read: (bytes, rowStart, index) => bytes[rowStart + index] };
  if (!raw && (bits === 16 || bits === 32 || bits === 64)) {
    // The most significant byte is the 8-bit value.
    const size = bits / 8;
    const top = le ? size - 1 : 0;
    return { float, read: (bytes, rowStart, index) => bytes[rowStart + index * size + top] };
  }
  const max = 2 ** bits - 1;
  return {
    float,
    read(bytes, rowStart, index) {
      const value = readBits(bytes, rowStart * 8 + index * bits, bits);
      return raw ? value : Math.round((value * 255) / max);
    },
  };
}

function labToRgb(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const cube = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  // D50 white, as print files use.
  const x = 0.9642 * cube(fy + a / 500);
  const y = cube(fy);
  const z = 0.8249 * cube(fy - b / 200);
  const gamma = (v: number) =>
    255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
  return [
    gamma(3.1339 * x - 1.6169 * y - 0.4906 * z),
    gamma(-0.9785 * x + 1.9160 * y + 0.0333 * z),
    gamma(0.0720 * x - 0.2290 * y + 1.4057 * z),
  ];
}

async function decodePage(file: Uint8Array, tags: Tags, le: boolean): Promise<TiffPage> {
  const one = (tag: number, fallback: number) => tags.get(tag)?.[0] ?? fallback;
  const width = one(TAG.width, 0);
  const height = one(TAG.height, 0);
  const compression = one(TAG.compression, 1);
  const bitList = tags.get(TAG.bits) ?? [1];
  const bits = bitList[0];
  const spp = one(TAG.samples, bitList.length);
  const photometric = one(TAG.photometric, spp >= 3 ? 2 : 1);
  const separate = one(TAG.planar, 1) === 2 && spp > 1;
  const float = one(TAG.sampleFormat, 1) === 3;
  const palette = photometric === 3;
  if (bits < 1 || bits > 64 || spp < 1 || bitList.some((b) => b !== bits)) {
    throw new Error("This TIFF mixes sample sizes in a way this tool cannot read.");
  }
  if (![0, 1, 2, 3, 4, 5, 6, 8].includes(photometric)) {
    throw new Error("This TIFF uses a colour model this tool cannot read.");
  }
  if ((photometric === 2 || photometric === 6 || photometric === 8) && spp < 3) throw notTiff();
  if (photometric === 5 && spp < 4) throw notTiff();

  const tiled = tags.has(TAG.tileOffsets);
  const blockWidth = tiled ? one(TAG.tileWidth, width) : width;
  const blockHeight = Math.min(
    tiled ? one(TAG.tileHeight, height) : one(TAG.rowsPerStrip, height) || height,
    tiled ? Infinity : height,
  );
  const offsets = tags.get(tiled ? TAG.tileOffsets : TAG.stripOffsets);
  if (!offsets || !blockWidth || !blockHeight) throw notTiff();
  const byteCounts = tags.get(tiled ? TAG.tileBytes : TAG.stripBytes);
  const across = Math.ceil(width / blockWidth);
  const down = Math.ceil(height / blockHeight);

  const channels = separate ? 1 : spp;
  const [subX, subY] = photometric === 6 ? (tags.get(TAG.subsampling) ?? [2, 2]) : [1, 1];
  const subsampled = photometric === 6 && (subX > 1 || subY > 1);
  if (subsampled && (separate || bits !== 8 || spp !== 3)) {
    throw new Error("This TIFF stores its colour in a way this tool cannot read.");
  }
  const rowBytes = Math.ceil((blockWidth * channels * bits) / 8);
  const reader = sampleReader(bits, float, palette, le);
  const samples: Uint8Array | Float32Array = float
    ? new Float32Array(width * height * spp)
    : new Uint8Array(width * height * spp);

  for (let block = 0; block < offsets.length && block < across * down * (separate ? spp : 1); block++) {
    const place = block % (across * down);
    const plane = separate ? Math.floor(block / (across * down)) : 0;
    const left = (place % across) * blockWidth;
    const top = Math.floor(place / across) * blockHeight;
    const rows = tiled ? blockHeight : Math.min(blockHeight, height - top);
    const from = offsets[block];
    if (from >= file.length) continue; // cut-off file: the rest stays empty
    const mcuBytes = subX * subY + 2;
    const unpackedSize = subsampled
      ? Math.ceil(blockWidth / subX) * Math.ceil(rows / subY) * mcuBytes
      : rowBytes * rows;
    const packed = file.subarray(from, byteCounts?.[block] ? from + byteCounts[block] : file.length);

    let bytes: Uint8Array;
    if (compression === 1) {
      // A copy: the predictor and bit order below write in place.
      bytes = new Uint8Array(unpackedSize);
      bytes.set(packed.subarray(0, unpackedSize));
    } else if (compression === 5) bytes = unpackLzw(packed, unpackedSize);
    else if (compression === 32773) bytes = unpackBits(packed, unpackedSize);
    else bytes = await unpackDeflate(packed, unpackedSize);

    if (one(TAG.fillOrder, 1) === 2 && bits < 8)
      for (let i = 0; i < bytes.length; i++) bytes[i] = REVERSED[bytes[i]];
    const predictor = one(TAG.predictor, 1);
    if ((predictor === 2 || predictor === 3) && compression !== 1 && compression !== 32773)
      undoPredictor(bytes, predictor, rowBytes, channels, bits, le);
    else if (predictor === 2 && compression === 1) undoPredictor(bytes, 2, rowBytes, channels, bits, le);

    const lastY = Math.min(rows, height - top);
    const lastX = Math.min(blockWidth, width - left);
    if (subsampled) {
      const unitsAcross = Math.ceil(blockWidth / subX);
      for (let y = 0; y < lastY; y++)
        for (let x = 0; x < lastX; x++) {
          const unit = (Math.floor(y / subY) * unitsAcross + Math.floor(x / subX)) * mcuBytes;
          const to = ((top + y) * width + left + x) * 3;
          samples[to] = bytes[unit + (y % subY) * subX + (x % subX)];
          samples[to + 1] = bytes[unit + mcuBytes - 2];
          samples[to + 2] = bytes[unit + mcuBytes - 1];
        }
    } else if (bits === 8 && !float && !separate && !tiled) {
      samples.set(bytes, top * width * spp);
    } else {
      for (let y = 0; y < lastY; y++) {
        let to = ((top + y) * width + left) * spp + plane;
        const row = y * rowBytes;
        if (separate) {
          for (let x = 0; x < lastX; x++, to += spp) samples[to] = reader.read(bytes, row, x);
        } else {
          for (let k = 0; k < lastX * spp; k++) samples[to++] = reader.read(bytes, row, k);
        }
      }
    }
  }

  const values = float ? floatsToBytes(samples as Float32Array) : (samples as Uint8Array);
  return {
    rgba: toRgba(values, width * height, spp, photometric, tags),
    width,
    height,
  };
}

/** 0–1 as it stands; anything wider (heights, measurements) is stretched to fit. */
function floatsToBytes(samples: Float32Array): Uint8Array {
  let min = 0;
  let max = 1;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) samples[i] = 0;
    else if (v < min) min = v;
    else if (v > max) max = v;
  }
  const out = new Uint8Array(samples.length);
  const scale = 255 / (max - min);
  for (let i = 0; i < samples.length; i++) out[i] = (samples[i] - min) * scale + 0.5;
  return out;
}

function toRgba(
  v: Uint8Array,
  pixels: number,
  spp: number,
  photometric: number,
  tags: Tags,
): Uint8Array {
  const out = new Uint8ClampedArray(pixels * 4);
  const colours = { 0: 1, 1: 1, 2: 3, 3: 1, 4: 1, 5: 4, 6: 3, 8: 3 }[photometric] ?? 1;
  // Kind 0 means "something, not alpha". No tag at all on a fourth channel is
  // how older programs wrote alpha.
  const extra = tags.get(TAG.extraSamples)?.[0] ?? (spp === colours + 1 && colours === 3 ? 2 : 0);
  const alphaAt = spp > colours && (extra === 1 || extra === 2) ? colours : -1;
  const map = tags.get(TAG.colorMap) ?? [];
  const mapSize = map.length / 3;
  const mapShift = map.some((c) => c > 255) ? 8 : 0;

  for (let i = 0, s = 0, d = 0; i < pixels; i++, s += spp, d += 4) {
    if (photometric === 2) {
      out[d] = v[s];
      out[d + 1] = v[s + 1];
      out[d + 2] = v[s + 2];
    } else if (photometric === 3) {
      const at = v[s];
      out[d] = map[at] >> mapShift;
      out[d + 1] = map[mapSize + at] >> mapShift;
      out[d + 2] = map[mapSize * 2 + at] >> mapShift;
    } else if (photometric === 5) {
      const light = 255 - v[s + 3];
      out[d] = ((255 - v[s]) * light) / 255;
      out[d + 1] = ((255 - v[s + 1]) * light) / 255;
      out[d + 2] = ((255 - v[s + 2]) * light) / 255;
    } else if (photometric === 6) {
      const y = v[s];
      const cb = v[s + 1] - 128;
      const cr = v[s + 2] - 128;
      out[d] = y + 1.402 * cr;
      out[d + 1] = y - 0.344136 * cb - 0.714136 * cr;
      out[d + 2] = y + 1.772 * cb;
    } else if (photometric === 8) {
      const signed = (b: number) => (b << 24) >> 24;
      [out[d], out[d + 1], out[d + 2]] = labToRgb(v[s] / 2.55, signed(v[s + 1]), signed(v[s + 2]));
    } else {
      const grey = photometric === 0 || photometric === 4 ? 255 - v[s] : v[s];
      out[d] = out[d + 1] = out[d + 2] = grey;
    }
    const alpha = alphaAt < 0 ? 255 : v[s + alphaAt];
    out[d + 3] = alpha;
    // Kind 1 is stored already multiplied by its alpha; canvas pixels are not.
    if (extra === 1 && alpha > 0 && alpha < 255)
      for (let c = 0; c < 3; c++) out[d + c] = (out[d + c] * 255) / alpha;
  }
  return new Uint8Array(out.buffer);
}

/** Turn the picture the way its orientation tag says to view it. */
function orient(page: TiffPage, orientation: number): TiffPage {
  if (orientation < 2 || orientation > 8) return page;
  const { width: w, height: h } = page;
  const swap = orientation >= 5;
  const outWidth = swap ? h : w;
  const outHeight = swap ? w : h;
  const src = new Uint32Array(page.rgba.buffer, page.rgba.byteOffset, w * h);
  const out = new Uint32Array(w * h);
  for (let y = 0; y < outHeight; y++)
    for (let x = 0; x < outWidth; x++) {
      let sx = swap ? y : x;
      let sy = swap ? x : y;
      if (orientation === 2 || orientation === 3 || orientation === 7 || orientation === 8) sx = w - 1 - sx;
      if (orientation === 3 || orientation === 4 || orientation === 6 || orientation === 7) sy = h - 1 - sy;
      out[y * outWidth + x] = src[sy * w + sx];
    }
  return { rgba: new Uint8Array(out.buffer), width: outWidth, height: outHeight };
}

async function libraryPage(buffer: ArrayBuffer, tags: Tags): Promise<TiffPage> {
  const UTIF = await import("utif2");
  const offset = tags.get(tags.has(TAG.tileOffsets) ? TAG.tileOffsets : TAG.stripOffsets)?.[0];
  // Its page list can differ from ours, so match on where the picture starts.
  const ifd = UTIF.decode(buffer).find((entry) => {
    const found = entry as unknown as Record<string, number[] | undefined>;
    return (found.t324 ?? found.t273)?.[0] === offset;
  });
  if (!ifd) throw notTiff();
  UTIF.decodeImage(buffer, ifd);
  return { rgba: new Uint8Array(UTIF.toRGBA8(ifd)), width: ifd.width, height: ifd.height };
}

export function openTiff(buffer: ArrayBuffer): TiffDocument {
  const { littleEndian, pages } = readDirectories(new DataView(buffer));
  return {
    pageCount: pages.length,
    async page(index) {
      const directory = pages[index];
      if (!directory) throw new Error(`This TIFF has no page ${index + 1}`);
      const { tags } = directory;
      const width = tags.get(TAG.width)?.[0] ?? 0;
      const height = tags.get(TAG.height)?.[0] ?? 0;
      if (width <= 0 || height <= 0) throw notTiff();
      if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
        throw new Error(
          `This TIFF is ${width.toLocaleString("en")} × ${height.toLocaleString("en")} pixels, which is more than a browser can draw.`,
        );
      }
      const compression = tags.get(TAG.compression)?.[0] ?? 1;
      let page: TiffPage;
      if (LIBRARY_COMPRESSIONS.has(compression)) {
        page = await libraryPage(buffer, tags);
      } else if ([1, 5, 8, 32773, 32946].includes(compression)) {
        page = await decodePage(new Uint8Array(buffer), tags, littleEndian);
      } else {
        const name = COMPRESSION_NAMES[compression] ?? `type ${compression}`;
        throw new Error(
          `This TIFF is packed with ${name} compression, which this tool cannot read. Save it again with LZW or no compression.`,
        );
      }
      if (page.width <= 0 || page.height <= 0 || page.rgba.length < page.width * page.height * 4) {
        throw notTiff();
      }
      return orient(page, tags.get(TAG.orientation)?.[0] ?? 1);
    },
  };
}
