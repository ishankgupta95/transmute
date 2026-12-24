/**
 * Reads a plain 16-bit WAV without the browser's decoder.
 *
 * An hour of stereo is 635 MB, and handing that to decodeAudioData cost about
 * 4 GB at its peak, once for the drawn waveform and again for the export. The
 * samples are already numbers, so this reads them from the file a few megabytes
 * at a time and holds nothing else.
 */

const CHUNK_BYTES = 8 * 1024 * 1024;

export interface Pcm16Wav {
  channels: number;
  sampleRate: number;
  frames: number;
  dataAt: number;
}

/** What the header declares, or null for anything but 16-bit PCM. */
export async function readPcm16Header(file: Blob): Promise<Pcm16Wav | null> {
  if (file.size < 44) return null;
  const read = async (at: number, length: number) =>
    new DataView(await file.slice(at, at + length).arrayBuffer());
  const tag = (v: DataView, o: number) =>
    String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

  const riff = await read(0, 12);
  if (tag(riff, 0) !== "RIFF" || tag(riff, 8) !== "WAVE") return null;

  let channels = 0;
  let sampleRate = 0;
  // A file with this many chunks before its sound is not one to walk by hand.
  for (let at = 12, n = 0; at + 8 <= file.size && n < 64; n++) {
    const chunk = await read(at, 34);
    const id = tag(chunk, 0);
    const size = chunk.getUint32(4, true);
    if (id === "fmt ") {
      if (chunk.byteLength < 24) return null;
      const format = chunk.getUint16(8, true);
      // 0xFFFE: the sub-format GUID starts with the real format code.
      const real = format === 0xfffe && size >= 26 ? chunk.getUint16(32, true) : format;
      if (real !== 1 || chunk.getUint16(22, true) !== 16) return null;
      channels = chunk.getUint16(10, true);
      sampleRate = chunk.getUint32(12, true);
    } else if (id === "data") {
      if (channels < 1 || channels > 32 || sampleRate < 3000 || sampleRate > 768000) return null;
      const dataAt = at + 8;
      // FFmpeg writes 0xFFFFFFFF-style sizes when streaming; trust the file.
      const frames = Math.floor(Math.min(size, file.size - dataAt) / (2 * channels));
      return frames < 1 ? null : { channels, sampleRate, frames, dataAt };
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

/** Every sample in order, as interleaved runs that start on a whole frame. */
async function* sampleRuns(file: Blob, wav: Pcm16Wav): AsyncGenerator<Int16Array> {
  const frameBytes = 2 * wav.channels;
  const step = Math.floor(CHUNK_BYTES / frameBytes) * frameBytes;
  const end = wav.dataAt + wav.frames * frameBytes;
  for (let at = wav.dataAt; at < end; at += step) {
    yield new Int16Array(await file.slice(at, Math.min(end, at + step)).arrayBuffer());
  }
}

export async function decodePcm16Wav(file: Blob): Promise<AudioBuffer | null> {
  if (typeof AudioBuffer === "undefined") return null;
  const wav = await readPcm16Header(file);
  if (!wav) return null;

  const { channels, sampleRate, frames } = wav;
  const buffer = new AudioBuffer({ numberOfChannels: channels, length: frames, sampleRate });
  const out = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let frame = 0;
  for await (const run of sampleRuns(file, wav)) {
    const count = run.length / channels;
    for (let c = 0; c < channels; c++) {
      const target = out[c];
      for (let i = 0, from = c; i < count; i++, from += channels) {
        target[frame + i] = run[from] / 32768;
      }
    }
    frame += count;
  }
  return buffer;
}

/** The loudest sample of the first channel in each of `bars` equal parts. */
export async function pcm16Peaks(file: Blob, wav: Pcm16Wav, bars: number): Promise<number[]> {
  const block = Math.max(1, Math.floor(wav.frames / bars));
  const peaks = new Array<number>(bars).fill(0);
  let frame = 0;
  for await (const run of sampleRuns(file, wav)) {
    for (let at = 0; at < run.length; at += wav.channels, frame++) {
      const bar = Math.floor(frame / block);
      if (bar >= bars) return peaks;
      const v = Math.abs(run[at]) / 32768;
      if (v > peaks[bar]) peaks[bar] = v;
    }
  }
  return peaks;
}
