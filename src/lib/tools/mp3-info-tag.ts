/**
 * The first frame a well-made MP3 starts with: how many frames follow, and how
 * much of the start and end is the encoder's own padding.
 *
 * MP3 cannot start or stop at an arbitrary sample, so every encode carries
 * silence at both ends (1,105 samples at the start: 25 ms at 44.1 kHz, 50 ms at
 * 22.05). Players, browsers and `decodeAudioData` trim it only when this frame
 * says how much there is. Without it a converted clip starts late, runs long,
 * and clicks where two are joined or looped.
 *
 * Our LAME build streams its output and cannot go back to write this frame, so
 * it is made here from the finished stream.
 */

const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44100, 48000, 32000];

/** Samples LAME puts in front. The decoder adds its own 529, and knows to. */
const ENCODER_DELAY = 576;
/** The Info block plus LAME's extension to it. */
const TAG_BYTES = 120 + 36;

interface FrameHeader {
  mpeg1: boolean;
  mono: boolean;
  sampleRate: number;
  bytes: number;
}

function parseHeader(b1: number, b2: number, b3: number): FrameHeader | null {
  if ((b1 & 0xe6) !== 0xe2) return null; // sync, layer III
  const version = (b1 >> 3) & 3; // 3 = MPEG 1, 2 = MPEG 2, 0 = MPEG 2.5
  const rateIndex = (b2 >> 2) & 3;
  if (version === 1 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const kbps = (mpeg1 ? BITRATES_V1 : BITRATES_V2)[b2 >> 4];
  if (!kbps) return null;
  const sampleRate = RATES[rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const bytes = Math.floor(((mpeg1 ? 144_000 : 72_000) * kbps) / sampleRate) + ((b2 >> 1) & 1);
  return { mpeg1, mono: b3 >> 6 === 3, sampleRate, bytes };
}

const CRC_TABLE = Uint16Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1;
  return c;
});

function crc16(bytes: Uint8Array, crc = 0): number {
  for (let i = 0; i < bytes.length; i++) crc = (crc >> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 255];
  return crc;
}

/**
 * Build the frame for a finished constant-bitrate stream, or null when the
 * stream is not one this can describe (the file is still a valid MP3).
 *
 * `samples` and `sampleRate` describe what went INTO the encoder; at low
 * bitrates LAME writes a lower rate than it was given.
 */
export function buildMp3InfoFrame(
  chunks: readonly Uint8Array[],
  samples: number,
  sampleRate: number,
): Uint8Array<ArrayBuffer> | null {
  // Frames straddle chunks, so read through a cursor that only moves forward.
  let chunk = 0;
  let chunkStart = 0;
  const byteAt = (at: number): number => {
    while (chunk < chunks.length && at >= chunkStart + chunks[chunk].length) {
      chunkStart += chunks[chunk].length;
      chunk++;
    }
    return chunk < chunks.length ? chunks[chunk][at - chunkStart] : -1;
  };

  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  let first: (FrameHeader & { raw: number[] }) | null = null;
  let frames = 0;
  let at = 0;
  while (at + 4 <= total) {
    const raw = [byteAt(at), byteAt(at + 1), byteAt(at + 2), byteAt(at + 3)];
    const header = raw[0] === 0xff ? parseHeader(raw[1], raw[2], raw[3]) : null;
    if (!header) return null;
    first ??= { ...header, raw };
    frames++;
    at += header.bytes;
  }
  if (!first) return null;

  const perFrame = first.mpeg1 ? 1152 : 576;
  const length = Math.round((samples * first.sampleRate) / sampleRate);
  const padding = frames * perFrame - ENCODER_DELAY - length;
  if (padding < 0 || padding > 4095) return null;

  // Same settings as the audio, in a frame big enough to hold the tag.
  const tagAt = 4 + (first.mpeg1 ? (first.mono ? 17 : 32) : first.mono ? 9 : 17);
  let [, , b2] = first.raw;
  b2 &= ~2; // no padding slot
  let size = parseHeader(first.raw[1], b2, first.raw[3])!.bytes;
  while (size < tagAt + TAG_BYTES) {
    b2 += 0x10;
    const bigger = parseHeader(first.raw[1], b2, first.raw[3]);
    if (!bigger) return null;
    size = bigger.bytes;
  }

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  // The low bit of byte 1 set means "no checksum follows the header".
  out.set([0xff, first.raw[1] | 1, b2, first.raw[3]]);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  ascii(tagAt, "Info");
  view.setUint32(tagAt + 4, 0b1111); // frames, bytes, seek table and quality follow
  view.setUint32(tagAt + 8, frames);
  view.setUint32(tagAt + 12, total + size);
  for (let i = 0; i < 100; i++) out[tagAt + 16 + i] = Math.floor((i * 256) / 100);
  view.setUint32(tagAt + 116, 50);

  const lame = tagAt + 120;
  const kbps = (first.mpeg1 ? BITRATES_V1 : BITRATES_V2)[first.raw[2] >> 4];
  ascii(lame, "LAME3.100");
  out[lame + 9] = 1; // constant bitrate
  out[lame + 20] = Math.min(255, kbps);
  out[lame + 21] = ENCODER_DELAY >> 4;
  out[lame + 22] = ((ENCODER_DELAY & 15) << 4) | (padding >> 8);
  out[lame + 23] = padding & 255;
  view.setUint32(lame + 28, total + size);
  view.setUint16(lame + 32, chunks.reduce((crc, c) => crc16(c, crc), 0));
  view.setUint16(lame + 34, crc16(out.subarray(0, lame + 34)));
  return out;
}
