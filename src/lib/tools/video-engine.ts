/**
 * The video engine: reads a clip's own frames and turns them into an MP4, a
 * GIF or still pictures. Runs in `workers/video.worker.ts`, so nothing here
 * may touch the DOM.
 *
 * WHY IT DOES NOT USE A <video> ELEMENT. Until 2026-12-24 these tools played
 * the clip in a hidden <video> and kept whatever frames it presented. A player
 * is free to skip frames, and a hidden tab presents none: a clip came back with
 * 54 of its 180 frames and was reported as finished. It also ran no faster than
 * playback, always lost the first frame, and handed over a rotated clip's
 * pixels unrotated. Decoding the file directly yields every frame, in order,
 * with its real timestamp, as fast as the machine can go.
 *
 * Mediabunny (MPL-2.0, see /licenses) reads and writes the containers and
 * drives the browser's own decoders. H.264 encoding goes through
 * `pickH264Config`, which has already proved the config it returns.
 */
import {
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MATROSKA,
  MP4,
  MPEG_TS,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  VideoSampleSink,
  WEBM,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoSample,
} from "mediabunny";
import { GIFEncoder, applyPalette, quantize } from "gifenc";
import {
  UNREADABLE_VIDEO_MESSAGE,
  UNSUPPORTED_VIDEO_CODEC_MESSAGE,
  NO_SOUND_ENCODER_MESSAGE,
} from "@/lib/utils/webcodecs-support";
import type {
  CapturedFrame,
  FramesSettings,
  GifSettings,
  TranscodedClip,
  TranscodeSettings,
  VideoProbe,
} from "@/lib/workers/video-protocol";
import { toStereoFloats } from "./audio-pcm";
import { captionsAt, drawCaption } from "./caption-draw";
import { Resampler, TimeStretcher } from "./time-stretch";
import { pickH264Config } from "./video-utils";

type OnProgress = (percent: number) => void;

/**
 * Named one by one, NOT `ALL_FORMATS`: that list includes HLS, whose reader
 * fetches the URLs written inside the playlist. A file dropped on this page
 * must never be able to make it send a request.
 */
const LOCAL_FORMATS = [MP4, QTFF, WEBM, MATROSKA, MPEG_TS];

const KEYFRAME_SECONDS = 2;
/** Frames the encoder may hold before the decoder is made to wait. */
const MAX_ENCODE_QUEUE = 8;
/** Timestamps are read as fractions of a container's clock; ignore the dust. */
const EPSILON = 1e-4;

interface Clip {
  input: Input;
  video: InputVideoTrack;
  /** The first soundtrack this browser can decode. */
  audio: InputAudioTrack | null;
  /** A soundtrack exists, whether or not it can be decoded. */
  hasAudio: boolean;
}

/** Open a clip, hand it to `work`, and always release its decoders. */
async function withClip<T>(file: File, work: (clip: Clip) => Promise<T>): Promise<T> {
  const input = new Input({ source: new BlobSource(file), formats: LOCAL_FORMATS });
  try {
    let video: InputVideoTrack | null;
    let audioTracks: InputAudioTrack[];
    try {
      video = await input.getPrimaryVideoTrack();
      audioTracks = await input.getAudioTracks();
    } catch (cause) {
      throw new Error(UNREADABLE_VIDEO_MESSAGE, { cause });
    }
    if (!video) throw new Error(UNREADABLE_VIDEO_MESSAGE);
    if (!(await video.canDecode())) throw new Error(UNSUPPORTED_VIDEO_CODEC_MESSAGE);
    await assumePlayerColours(video);

    let audio: InputAudioTrack | null = null;
    for (const track of audioTracks) {
      if (await track.canDecode()) {
        audio = track;
        break;
      }
    }
    return await work({ input, video, audio, hasAudio: audioTracks.length > 0 });
  } finally {
    input.dispose();
  }
}

/**
 * Read an untagged clip's colours the way the browser's player does.
 *
 * Many WebMs never say which colour matrix they use. Chrome's player then
 * assumes BT.601 below 720 px high and BT.709 from there up (measured
 * 2026-12-24 over VP8 at eight sizes, 540x960 included, so it is the height
 * and not the longer side). The raw decoder is told BT.709 at every size, and
 * a small clip came out with its greens ~20 levels off. A clip that does say
 * is left alone.
 */
async function assumePlayerColours(video: InputVideoTrack): Promise<void> {
  const config = await video.getDecoderConfig();
  if (!config || config.colorSpace?.matrix) return;
  if ((await video.getSquarePixelHeight()) >= 720) return;
  const bt601: VideoColorSpaceInit = {
    primaries: "smpte170m",
    transfer: "smpte170m",
    matrix: "smpte170m",
    fullRange: config.colorSpace?.fullRange ?? false,
  };
  // The sinks ask the track for its config, so this is where to correct it.
  video.getDecoderConfig = async () => ({ ...config, colorSpace: bt601 });
}

export function probeClip(file: File): Promise<VideoProbe> {
  return withClip(file, async ({ input, video, audio, hasAudio }) => {
    const [pictureEndSeconds, durationSeconds, width, height, stats] = await Promise.all([
      video.computeDuration(),
      input.computeDuration(audio ? [video, audio] : [video]),
      video.getDisplayWidth(),
      video.getDisplayHeight(),
      video.computePacketStats(240),
    ]);
    if (!(durationSeconds > 0) || !(width > 0) || !(height > 0)) {
      throw new Error(UNREADABLE_VIDEO_MESSAGE);
    }
    return {
      durationSeconds,
      pictureEndSeconds,
      width,
      height,
      fps: Number.isFinite(stats.averagePacketRate) ? stats.averagePacketRate : 0,
      audio: audio ? "decodable" : hasAudio ? "undecodable" : "none",
    };
  });
}

/* ── MP4 ───────────────────────────────────────────────────────────────── */

export function transcodeClip(
  file: File,
  settings: TranscodeSettings,
  onProgress: OnProgress,
): Promise<TranscodedClip> {
  return withClip(file, async ({ video, audio }) => {
    const { from, to } = settings;
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });

    // A range can lie past the end of a soundtrack shorter than the picture.
    const soundtrack =
      audio &&
      settings.audioBitrate !== null &&
      (await audio.getFirstTimestamp()) < to - EPSILON &&
      (await audio.computeDuration()) > from + EPSILON
        ? await openSoundtrack(audio, settings, settings.audioBitrate)
        : null;

    const pictures = new EncodedVideoPacketSource("avc");
    output.addVideoTrack(pictures);
    if (soundtrack) output.addAudioTrack(soundtrack.source);

    try {
      await output.start();
      // Together, so the two tracks are written interleaved.
      await Promise.all([
        encodePictures(video, pictures, settings, onProgress),
        soundtrack?.write(),
      ]);
      await output.finalize();
    } catch (err) {
      await output.cancel().catch(() => {
        /* already failing; the first error is the one to report */
      });
      throw err;
    }
    if (!target.buffer) throw new Error("The MP4 could not be written.");
    return { bytes: target.buffer, sound: soundtrack?.kind ?? null };
  });
}

async function encodePictures(
  track: InputVideoTrack,
  destination: EncodedVideoPacketSource,
  settings: TranscodeSettings,
  onProgress: OnProgress,
): Promise<void> {
  const { from, to, width, height, videoBitrate, fps, maxFps, speed = 1 } = settings;
  const outputFps = Math.min((fps > 0 ? fps : 30) * speed, maxFps ?? Infinity);
  const config = await pickH264Config({
    width,
    height,
    bitrate: videoBitrate,
    framerate: Math.max(1, Math.round(outputFps)),
  });
  // An HDR clip is drawn to a canvas too: that converts it to the 8-bit colour
  // H.264 High can hold.
  const render = frameRenderer(settings, await track.hasHighDynamicRange());

  let failure: unknown = null;
  let wake: (() => void) | null = null;
  const fail = (err: unknown) => {
    failure ??= err;
    wake?.();
  };
  // Chunks must reach the file in order, and writing one is asynchronous.
  let written = Promise.resolve();
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      written = written
        .then(() => destination.add(EncodedPacket.fromEncodedChunk(chunk), meta))
        .catch(fail);
    },
    error: fail,
  });
  encoder.addEventListener("dequeue", () => wake?.());

  try {
    encoder.configure(config);
    let count = 0;
    let nextKeyframe = 0;
    let due = 0;
    for await (const sample of new VideoSampleSink(track).samples(from, to)) {
      try {
        if (failure) throw failure;
        // The first picture always opens the file. A clip whose picture starts
        // a moment after its sound would otherwise open on black.
        const at = count === 0 ? 0 : Math.max(0, sample.timestamp - from) / speed;
        if (maxFps !== null) {
          if (at + EPSILON < due) continue;
          due = Math.max(due + 1 / maxFps, at + 0.5 / maxFps);
        }

        const end = (Math.min(to, sample.timestamp + sample.duration) - from) / speed;
        const frame = render(sample, at, Math.max(0, end - at));
        const keyFrame = at + EPSILON >= nextKeyframe;
        if (keyFrame) nextKeyframe = at + KEYFRAME_SECONDS;
        encoder.encode(frame, { keyFrame });
        frame.close();
        count++;
        onProgress(Math.min(99, ((at * speed) / (to - from)) * 100));
      } finally {
        sample.close();
      }
      while (encoder.encodeQueueSize > MAX_ENCODE_QUEUE && !failure) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }
    if (failure) throw failure;
    if (count === 0) throw new Error("There are no pictures in this part of the video.");
    await encoder.flush();
    await written;
    if (failure) throw failure;
    destination.close();
  } catch (err) {
    // An encoder that has failed also makes the next `encode()` throw "closed
    // codec". The first error is the cause.
    throw failure ?? err;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}

/**
 * Turns decoded samples into frames of exactly `width`×`height`, upright.
 *
 * A frame already that size goes straight to the encoder. Anything else is
 * drawn first. Rotation must be checked by itself: a phone's portrait clip is
 * stored as landscape pixels plus a "turn this" note, and the encoder ignores
 * the note.
 */
function frameRenderer(
  { width, height, crop, captions }: TranscodeSettings,
  alwaysDraw: boolean,
) {
  let ctx: OffscreenCanvasRenderingContext2D | null = null;
  return (sample: VideoSample, atSeconds: number, durationSeconds: number): VideoFrame => {
    const timing = {
      timestamp: Math.round(atSeconds * 1e6),
      duration: Math.round(durationSeconds * 1e6),
    };
    const { visibleRect } = sample;
    if (
      !alwaysDraw &&
      !crop &&
      !captions &&
      sample.rotation === 0 &&
      !sample.flip &&
      visibleRect.width === width &&
      visibleRect.height === height &&
      sample.displayWidth === width
    ) {
      const source = sample.toVideoFrame();
      try {
        return new VideoFrame(source, timing);
      } finally {
        source.close();
      }
    }
    ctx ??= canvasContext(width, height, { alpha: false });
    if (crop) {
      sample.draw(ctx, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    } else {
      sample.draw(ctx, 0, 0, width, height);
    }
    if (captions) {
      const text = captionsAt(captions.cues, Math.max(0, sample.timestamp));
      drawCaption(ctx, width, height, text, captions.style);
    }
    return new VideoFrame(ctx.canvas, timing);
  };
}

function canvasContext(
  width: number,
  height: number,
  options?: CanvasRenderingContext2DSettings,
): OffscreenCanvasRenderingContext2D {
  const ctx = new OffscreenCanvas(width, height).getContext("2d", options);
  if (!ctx) throw new Error("This browser wouldn't give the page a 2D canvas to draw frames on.");
  // The default skips source pixels when shrinking and leaves jagged edges.
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

const FALLBACK_SAMPLE_RATE = 48_000;

interface Soundtrack {
  kind: NonNullable<TranscodedClip["sound"]>;
  source: AudioSampleSource | EncodedAudioPacketSource;
  write(): Promise<void>;
}

/**
 * How this soundtrack will be written, or a plain refusal before any frame is
 * encoded.
 *
 * AAC is what every player expects in an MP4, but not every browser can write
 * it: Chromium on Linux has no AAC encoder (seen 2026-12-24 in Playwright's
 * build). There the file's own AAC is copied when it can be, and Opus, which
 * every Chromium writes, is used for the rest.
 */
async function openSoundtrack(
  track: InputAudioTrack,
  settings: TranscodeSettings,
  bitrate: number,
): Promise<Soundtrack> {
  const encoded = async (kind: "aac" | "opus"): Promise<Soundtrack | null> => {
    const source = await soundEncoder(track, kind, bitrate);
    return source && { kind, source, write: () => encodeSound(track, source, settings) };
  };
  const soundtrack =
    (await encoded("aac")) ??
    (await copiedAac(track, settings, bitrate)) ??
    (await encoded("opus"));
  if (!soundtrack) throw new Error(NO_SOUND_ENCODER_MESSAGE);
  return soundtrack;
}

/** An encoder at the source's sample rate when it takes that, or null. */
async function soundEncoder(
  track: InputAudioTrack,
  codec: "aac" | "opus",
  bitrate: number,
): Promise<AudioSampleSource | null> {
  const fullCodecString = codec === "aac" ? "mp4a.40.2" : "opus";
  const numberOfChannels = Math.min(2, await track.getNumberOfChannels());
  // An MP4 always states Opus at 48 kHz, so that is what it is given.
  const rates = codec === "aac" ? [await track.getSampleRate(), FALLBACK_SAMPLE_RATE] : [FALLBACK_SAMPLE_RATE];
  for (const sampleRate of new Set(rates)) {
    const support = await AudioEncoder.isConfigSupported({
      codec: fullCodecString,
      numberOfChannels,
      sampleRate,
      bitrate,
    }).catch(() => null);
    if (!support?.supported) continue;
    return new AudioSampleSource({
      codec,
      fullCodecString,
      quality: new Quality({ bitrate }),
      transform: { numberOfChannels, sampleRate },
    });
  }
  return null;
}

/** Room for a variable bitrate to sit a little over the one asked for. */
const COPY_BITRATE_SLACK = 1.1;

/**
 * The source's own AAC, untouched. Not when the sound has to change (another
 * speed, more than two channels), nor when it is bigger than the plan allows:
 * a size target was solved for `bitrate`.
 */
async function copiedAac(
  track: InputAudioTrack,
  settings: TranscodeSettings,
  bitrate: number,
): Promise<Soundtrack | null> {
  if ((settings.speed ?? 1) !== 1 || (await track.getCodec()) !== "aac") return null;
  if ((await track.getNumberOfChannels()) > 2) return null;
  const decoderConfig = await track.getDecoderConfig();
  if (!decoderConfig?.description) return null;
  const { averageBitrate } = await track.computePacketStats(500);
  if (averageBitrate > bitrate * COPY_BITRATE_SLACK) return null;

  const source = new EncodedAudioPacketSource("aac");
  return {
    kind: "copied",
    source,
    async write() {
      const { from, to } = settings;
      for await (const packet of new EncodedPacketSink(track).packets()) {
        // Whole packets only, a fiftieth of a second each, so the sound starts
        // that much late at most and never early.
        if (packet.timestamp < from - EPSILON) continue;
        if (packet.timestamp >= to - EPSILON) break;
        await source.add(packet.clone({ timestamp: Math.max(0, packet.timestamp - from) }), { decoderConfig });
      }
      source.close();
    },
  };
}

async function encodeSound(
  track: InputAudioTrack,
  destination: AudioSampleSource,
  { from, to, speed = 1, pitchFollows = false }: TranscodeSettings,
): Promise<void> {
  const pace = speed === 1 ? null : new PaceChanger(destination, speed, pitchFollows);
  for await (const decoded of new AudioSampleSink(track).samples(from, to)) {
    const rate = decoded.sampleRate;
    const first = Math.max(0, Math.round((from - decoded.timestamp) * rate));
    const last = Math.min(decoded.numberOfFrames, Math.round((to - decoded.timestamp) * rate));
    if (last <= first) {
      decoded.close();
      continue;
    }
    const kept = decoded.trim(first, last);
    decoded.close();
    const sample = kept.numberOfChannels > 2 ? foldToStereo(kept) : kept;
    if (pace) {
      await pace.add(sample, Math.max(0, sample.timestamp - from));
      sample.close();
      continue;
    }
    sample.setTimestamp(Math.max(0, sample.timestamp - from));
    await destination.add(sample);
    sample.close();
  }
  await pace?.finish();
  destination.close();
}

function planesOf(sample: AudioSample): Float32Array[] {
  return Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
    const plane = new Float32Array(sample.numberOfFrames);
    sample.copyTo(plane, { planeIndex, format: "f32-planar" });
    return plane;
  });
}

/**
 * Writes a soundtrack at another speed, a few seconds at a time.
 *
 * A gap in the source (a soundtrack that starts late) is filled with silence,
 * so everything after it still lands with its picture.
 */
class PaceChanger {
  /** Keeps the pitch, or lets it move, one of them per soundtrack. */
  private shape: { push(p: Float32Array[]): Float32Array[]; flush(): Float32Array[] } | null = null;
  private waiting: Float32Array[][] = [];
  private waitingFrames = 0;
  private rate = 0;
  private channels = 0;
  private read = 0;
  private written = 0;

  constructor(
    private readonly destination: AudioSampleSource,
    private readonly speed: number,
    private readonly pitchFollows: boolean,
  ) {}

  async add(sample: AudioSample, atSeconds: number): Promise<void> {
    if (!this.rate) {
      this.rate = sample.sampleRate;
      this.channels = sample.numberOfChannels;
      if (this.pitchFollows) {
        const each = Array.from({ length: this.channels }, () => new Resampler(this.speed));
        this.shape = {
          push: (planes) => planes.map((plane, c) => each[c].push(plane)),
          flush: () => each.map((r) => r.flush()),
        };
      } else {
        this.shape = new TimeStretcher(this.channels, this.rate, this.speed);
      }
    }
    const gap = Math.round(atSeconds * this.rate) - this.read;
    // Under a hundredth of a second is rounding, not silence.
    if (gap > this.rate / 100) {
      this.hold(Array.from({ length: this.channels }, () => new Float32Array(gap)));
    }
    this.hold(planesOf(sample));
    if (this.waitingFrames >= this.rate * 2) await this.write(false);
  }

  async finish(): Promise<void> {
    if (this.rate) await this.write(true);
  }

  private hold(planes: Float32Array[]): void {
    this.waiting.push(planes);
    this.waitingFrames += planes[0].length;
    this.read += planes[0].length;
  }

  private async write(last: boolean): Promise<void> {
    const joined = Array.from({ length: this.channels }, (_, c) => {
      const plane = new Float32Array(this.waitingFrames);
      let at = 0;
      for (const piece of this.waiting) {
        plane.set(piece[c] ?? piece[0], at);
        at += piece[0].length;
      }
      return plane;
    });
    this.waiting = [];
    this.waitingFrames = 0;
    if (!this.shape) return;
    if (joined[0].length) await this.emit(this.shape.push(joined));
    if (last) await this.emit(this.shape.flush());
  }

  private async emit(planes: Float32Array[]): Promise<void> {
    const frames = planes[0].length;
    if (!frames) return;
    const data = new Float32Array(frames * planes.length);
    planes.forEach((plane, c) => data.set(plane, c * frames));
    const sample = new AudioSample({
      data,
      format: "f32-planar",
      numberOfChannels: planes.length,
      sampleRate: this.rate,
      timestamp: this.written / this.rate,
    });
    this.written += frames;
    await this.destination.add(sample);
    sample.close();
  }
}

/**
 * Surround to stereo with the same ITU-R BS.775 matrix as the MP3 encoder, so
 * the centre channel (usually the dialogue) survives. See audio-pcm.ts.
 */
function foldToStereo(sample: AudioSample): AudioSample {
  const { numberOfFrames, sampleRate, timestamp } = sample;
  const channels = planesOf(sample);
  sample.close();
  const [left, right] = toStereoFloats(channels);
  const data = new Float32Array(numberOfFrames * 2);
  data.set(left, 0);
  data.set(right ?? left, numberOfFrames);
  return new AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate, timestamp });
}

/* ── GIF ───────────────────────────────────────────────────────────────── */

export function encodeGif(
  file: File,
  { from, to, fps, width, height }: GifSettings,
  onProgress: OnProgress,
): Promise<ArrayBuffer> {
  return withClip(file, async ({ video }) => {
    const ctx = canvasContext(width, height, { willReadFrequently: true });
    const gif = GIFEncoder();
    const total = Math.max(1, Math.round((to - from) * fps));
    const startsAt = await video.getFirstTimestamp();
    const times = Array.from({ length: total }, (_, i) => Math.max(startsAt, from + i / fps));

    let frames = 0;
    let shown: {
      source: number;
      startCs: number;
      index: Uint8Array;
      palette: ReturnType<typeof quantize>;
    } | null = null;
    // A GIF holds hundredths of a second. Rounding each frame's END rather than
    // its length keeps the total exact: 1/30 s becomes 3, 3, 4, 3, 3, 4…
    const writeShown = (endCs: number) => {
      if (!shown) return;
      gif.writeFrame(shown.index, width, height, {
        palette: shown.palette,
        delay: Math.max(2, endCs - shown.startCs) * 10,
        dispose: 2,
        ...(frames === 0 ? { first: true, repeat: 0 } : {}),
      });
      frames++;
    };

    let i = 0;
    for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(times)) {
      const slot = i++;
      if (!sample) continue;
      try {
        // Slower source than the GIF: the same picture simply stays up longer.
        if (shown && shown.source === sample.timestamp) continue;
        const startCs = Math.round((slot / fps) * 100);
        writeShown(startCs);
        ctx.clearRect(0, 0, width, height);
        sample.draw(ctx, 0, 0, width, height);
        const { data } = ctx.getImageData(0, 0, width, height);
        const palette = quantize(data, 256, { format: "rgb444" });
        shown = {
          source: sample.timestamp,
          startCs,
          index: applyPalette(data, palette, "rgb444"),
          palette,
        };
      } finally {
        sample.close();
        onProgress(Math.min(99, (i / total) * 100));
      }
    }
    writeShown(Math.round((to - from) * 100));
    if (frames === 0) throw new Error("No frames were captured from this clip.");
    gif.finish();
    return gif.bytes().slice().buffer as ArrayBuffer;
  });
}

/* ── Still pictures ────────────────────────────────────────────────────── */

export function captureFrames(
  file: File,
  { times, width, height, mime, quality }: FramesSettings,
  onProgress: OnProgress,
): Promise<CapturedFrame[]> {
  return withClip(file, async ({ video }) => {
    const ctx = canvasContext(width, height);
    const startsAt = await video.getFirstTimestamp();
    const captured: CapturedFrame[] = [];
    let done = 0;
    const moments = times.map((t) => Math.max(startsAt, t));
    for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(moments)) {
      done++;
      if (!sample) continue;
      try {
        const timeSeconds = Math.max(0, sample.timestamp);
        // Two moments inside one picture: save it once. The caller says so.
        if (captured.at(-1)?.timeSeconds === timeSeconds) continue;
        // One canvas serves every frame, and a WebM can be transparent, so the
        // previous picture has to go or it shows through this one.
        ctx.clearRect(0, 0, width, height);
        sample.draw(ctx, 0, 0, width, height);
        captured.push({ timeSeconds, blob: await ctx.canvas.convertToBlob({ type: mime, quality }) });
      } finally {
        sample.close();
        onProgress((done / times.length) * 100);
      }
    }
    return captured;
  });
}
