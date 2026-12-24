/**
 * Faster or slower sound without changing its pitch, and the reverse.
 *
 * WSOLA: the output is built from 40 ms pieces of the source laid 20 ms apart.
 * Taking the pieces from closer together or further apart changes the length;
 * nudging each one up to 10 ms to where it best continues the last keeps the
 * waveform's cycles whole, so the pitch stays put and the joins do not buzz.
 *
 * LEAF MODULE: the audio and video workers both bundle it. No imports.
 */

/** Feed it sound in any size of piece; it answers with what is finished. */
export class TimeStretcher {
  private readonly hop: number;
  private readonly search: number;
  private readonly rise: Float32Array;
  /** Source samples not yet finished with. `base` is the first one's position. */
  private held: Float32Array[];
  private mix = new Float32Array(0);
  private base = 0;
  private received = 0;
  private emitted = 0;
  private step = 0;
  /** Where the piece laid down last would carry on. */
  private next = 0;

  constructor(
    private readonly channels: number,
    sampleRate: number,
    private readonly speed: number,
  ) {
    this.hop = Math.max(16, Math.round(sampleRate * 0.02));
    this.search = Math.max(8, Math.round(sampleRate * 0.01));
    this.held = Array.from({ length: channels }, () => new Float32Array(0));
    // Two neighbouring pieces always add up to exactly 1.
    this.rise = Float32Array.from(
      { length: this.hop },
      (_, i) => Math.sin(((i + 0.5) / this.hop) * (Math.PI / 2)) ** 2,
    );
  }

  push(chunk: readonly Float32Array[]): Float32Array[] {
    this.append(chunk);
    this.received += chunk[0].length;
    return this.lay(Infinity);
  }

  /** Everything left, ending where the source's own end lands. */
  flush(): Float32Array[] {
    const total = Math.round(this.received / this.speed);
    const pad = new Float32Array(this.search + this.hop * 3);
    this.append(Array.from({ length: this.channels }, () => pad));
    const out = this.lay(total - this.emitted);
    return out;
  }

  private append(chunk: readonly Float32Array[]): void {
    const size = chunk[0].length;
    const grow = (old: Float32Array, more: Float32Array) => {
      const joined = new Float32Array(old.length + more.length);
      joined.set(old);
      joined.set(more, old.length);
      return joined;
    };
    this.held = this.held.map((old, c) => grow(old, chunk[c]));
    const mono = new Float32Array(size);
    for (const plane of chunk) for (let i = 0; i < size; i++) mono[i] += plane[i];
    this.mix = grow(this.mix, mono);
  }

  private lay(limit: number): Float32Array[] {
    const { hop, search } = this;
    const pieces: Float32Array[][] = [];
    let made = 0;
    while (made < limit) {
      const target = Math.round(this.step * hop * this.speed);
      const end = this.base + this.mix.length;
      if (Math.max(target + search, this.next) + hop > end) break;
      const at = this.step === 0 ? 0 : this.bestStart(target);
      pieces.push(
        this.held.map((plane) => {
          const out = new Float32Array(hop);
          const from = this.next - this.base;
          const to = at - this.base;
          for (let i = 0; i < hop; i++) {
            out[i] = plane[from + i] * (1 - this.rise[i]) + plane[to + i] * this.rise[i];
          }
          return out;
        }),
      );
      made += hop;
      this.next = at + hop;
      this.step++;
      this.forget();
    }
    const size = Math.max(0, Math.min(made, limit));
    this.emitted += size;
    return Array.from({ length: this.channels }, (_, c) => {
      const out = new Float32Array(size);
      pieces.forEach((piece, i) => {
        const at = i * hop;
        if (at < size) out.set(at + hop > size ? piece[c].subarray(0, size - at) : piece[c], at);
      });
      return out;
    });
  }

  /** The start near `target` whose sound best matches what was coming next. */
  private bestStart(target: number): number {
    const { hop, search, mix, base } = this;
    const from = this.next - base;
    const score = (at: number, stride: number) => {
      let same = 0;
      let energy = 1e-9;
      for (let i = 0; i < hop; i += stride) {
        const v = mix[at + i];
        same += v * mix[from + i];
        energy += v * v;
      }
      return same / Math.sqrt(energy);
    };
    const low = Math.max(0, target - search - base);
    const high = target + search - base;
    const pick = (a: number, b: number, jump: number, stride: number) => {
      let best = a;
      let top = -Infinity;
      for (let at = a; at <= b; at += jump) {
        const s = score(at, stride);
        if (s > top) {
          top = s;
          best = at;
        }
      }
      return best;
    };
    const rough = pick(low, high, 4, 4);
    return pick(Math.max(low, rough - 3), Math.min(high, rough + 3), 1, 2) + base;
  }

  private forget(): void {
    const target = Math.round(this.step * this.hop * this.speed);
    const keep = Math.min(this.next, target - this.search) - this.base;
    // In batches: moving the rest down for every 20 ms piece would be slow.
    if (keep < 1 << 16) return;
    this.held = this.held.map((plane) => plane.slice(keep));
    this.mix = this.mix.slice(keep);
    this.base += keep;
  }
}

const HALF_WIDTH = 16;
const PHASES = 512;

/**
 * Reads one channel at `rate` times its speed, as a turntable would: the pitch
 * moves with it. A 32-point windowed sinc, narrowed when speeding up so the
 * highest notes disappear instead of folding back as whistles. Pieces of any
 * size join up exactly.
 */
export class Resampler {
  private readonly half: number;
  private readonly table: Float32Array;
  private held: Float32Array;
  private base: number;
  private received = 0;
  private made = 0;

  constructor(private readonly rate: number) {
    const cutoff = Math.min(1, 1 / rate);
    const half = (this.half = Math.ceil(HALF_WIDTH / cutoff));
    const taps = half * 2;
    const table = (this.table = new Float32Array((PHASES + 1) * taps));
    for (let p = 0; p <= PHASES; p++) {
      let sum = 0;
      for (let t = 0; t < taps; t++) {
        const x = t - half + 1 - p / PHASES;
        const angle = Math.PI * x * cutoff;
        const sinc = x === 0 ? 1 : Math.sin(angle) / angle;
        const turn = (Math.PI * x) / half;
        const blackman = Math.abs(x) >= half ? 0 : 0.42 + 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn);
        sum += table[p * taps + t] = sinc * blackman;
      }
      for (let t = 0; t < taps; t++) table[p * taps + t] /= sum;
    }
    // Silence in front, so the first samples are treated like any other.
    this.held = new Float32Array(half);
    this.base = -half;
  }

  push(samples: Float32Array): Float32Array {
    this.received += samples.length;
    this.append(samples);
    return this.read(Infinity);
  }

  flush(): Float32Array {
    this.append(new Float32Array(this.half * 2 + Math.ceil(this.rate)));
    return this.read(Math.round(this.received / this.rate));
  }

  private append(samples: Float32Array): void {
    const joined = new Float32Array(this.held.length + samples.length);
    joined.set(this.held);
    joined.set(samples, this.held.length);
    this.held = joined;
  }

  private read(until: number): Float32Array {
    const { rate, half, table, held, base } = this;
    const taps = half * 2;
    const reach = Math.floor((base + held.length - half - 1) / rate) + 1;
    const end = Math.max(this.made, Math.min(until, reach));
    const out = new Float32Array(end - this.made);
    for (let i = 0; i < out.length; i++) {
      const at = (this.made + i) * rate;
      const whole = Math.floor(at);
      const row = Math.round((at - whole) * PHASES) * taps;
      const first = whole - half + 1 - base;
      let v = 0;
      for (let t = 0; t < taps; t++) v += held[first + t] * table[row + t];
      out[i] = v;
    }
    this.made = end;
    const keep = Math.floor(end * rate) - half - base;
    if (keep > 0) {
      this.held = held.slice(keep);
      this.base += keep;
    }
    return out;
  }
}

export function resampleBy(samples: Float32Array, rate: number): Float32Array {
  if (rate === 1) return samples;
  const resampler = new Resampler(rate);
  const body = resampler.push(samples);
  const tail = resampler.flush();
  const out = new Float32Array(body.length + tail.length);
  out.set(body);
  out.set(tail, body.length);
  return out;
}

export interface SpeedChange {
  /** 2 is twice as fast, so half as long. */
  speed: number;
  /** 2 is an octave up. Equal to `speed` means the pitch simply follows it. */
  pitch: number;
}

/** A whole recording at once. `onProgress` runs 0–100. */
export function changeSpeed(
  channels: Float32Array[],
  sampleRate: number,
  { speed, pitch }: SpeedChange,
  onProgress?: (percent: number) => void,
): Float32Array[] {
  const stretch = speed / pitch;
  let shaped = channels;
  if (Math.abs(stretch - 1) > 1e-6) {
    const stretcher = new TimeStretcher(channels.length, sampleRate, stretch);
    const length = channels[0].length;
    const out = channels.map(() => new Float32Array(Math.round(length / stretch)));
    let at = 0;
    const keep = (piece: Float32Array[]) => {
      const room = out[0].length - at;
      piece.forEach((plane, c) => out[c].set(plane.length > room ? plane.subarray(0, room) : plane, at));
      at += Math.min(room, piece[0].length);
    };
    const STEP = sampleRate * 4;
    for (let from = 0; from < length; from += STEP) {
      keep(stretcher.push(channels.map((plane) => plane.subarray(from, from + STEP))));
      onProgress?.((Math.min(length, from + STEP) / length) * 100);
    }
    keep(stretcher.flush());
    shaped = out;
  }
  return pitch === 1 ? shaped : shaped.map((plane) => resampleBy(plane, pitch));
}
