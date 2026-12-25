import { describe, it, expect, vi, beforeEach } from "vitest";

/*
  What is under test is the DECISION and the READING, not the DSP: which argv
  this module hands FFmpeg, and what it believes about a run afterwards. The
  core is mocked; every measurement the module acts on was taken against the
  real one (headless Chromium, the shipped `public/ffmpeg-core.wasm`,
  2026-09-05) and is recorded in the module header.

  THE LOGS BELOW ARE REAL, captured from the shipped core running

    -i in.wav -af ebur128=peak=true:framelog=verbose -f null -

  "Threshold" appears twice, under loudness and under range, and only the first
  is the one we want.
*/
const measureLog = (rate: number, i: string, threshold: string, lra: string, peak: string) => [
  "Input #0, wav, from 'in.wav':",
  "  Duration: 00:02:00.00, bitrate: 1411 kb/s",
  `  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), ${rate} Hz, stereo, s16, 1411 kb/s`,
  "Stream mapping:",
  "  Stream #0:0 -> #0:0 (pcm_s16le (native) -> pcm_s16le (native))",
  "Output #0, null, to 'pipe:':",
  "  Stream #0:0: Audio: pcm_s16le, 48000 Hz, stereo, s16, 1536 kb/s",
  "size=N/A time=00:02:00.00 bitrate=N/A speed= 246x    ",
  "[Parsed_ebur128_0 @ 0xe30b30] Summary:",
  "",
  "  Integrated loudness:",
  `    I:         ${i} LUFS`,
  `    Threshold: ${threshold} LUFS`,
  "",
  "  Loudness range:",
  `    LRA:         ${lra} LU`,
  "    Threshold: -37.7 LUFS",
  "    LRA low:   -20.0 LUFS",
  "    LRA high:  -16.8 LUFS",
  "",
  "  True peak:",
  `    Peak:       ${peak} dBFS`,
  "Aborted()",
];
/** Room above the peaks: +0.8 dB reaches the podcast target. */
const ROOMY_LOG = measureLog(44100, "-16.8", "-27.0", "3.3", "-5.4");
/** Quiet with one loud moment: +12 dB would clip. */
const PEAKY_LOG = measureLog(44100, "-28.2", "-38.2", "2.7", "-0.5");
const SILENT_LOG = measureLog(44100, "-70.0", "0.0", "0.0", "-inf");

/*
  A real `silenceremove` run's log, both ends trimmed off the 5.500 s gap
  fixture. ffprobe said the output was 3.50 s; the last `time=` line says 03.49,
  which is the ~0.05 s the module documents and refuses to over-report.
*/
const SILENCE_LOG: string[] = [
  "Input #0, wav, from 'gap.wav':",
  "  Duration: 00:00:05.50, bitrate: 1411 kb/s",
  "  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, stereo, s16, 1411 kb/s",
  "Output #0, wav, to 'desilenced.wav':",
  "  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, stereo, s16, 1411 kb/s",
  "size=       0kB time=00:00:00.00 bitrate=N/A speed=N/A    ",
  "size=     603kB time=00:00:03.49 bitrate=1411.4kbits/s speed= 556x",
  "video:0kB audio:603kB subtitle:0kB other streams:0kB global headers:0kB muxing overhead: 0.006871%",
  "Aborted()",
];

const { mockExec, mockReadFile, mockDeleteFile, mockMountInputFile, mockUnmountInputFile } =
  vi.hoisted(() => ({
    mockExec: vi.fn(),
    mockReadFile: vi.fn(),
    mockDeleteFile: vi.fn(),
    mockMountInputFile: vi.fn(),
    mockUnmountInputFile: vi.fn(),
  }));

/*
  The queue of log batches the fake core "prints", one batch per `exec`. This is
  what stands in for the scoped `onLog` sink added to ffmpeg-loader.ts: the mock
  below hands each batch to whatever callback the module passed in `ctx.onLog`,
  which is exactly the plumbing the real loader provides.
*/
let logBatches: string[][] = [];
let lastCtx: { onLog?: (line: string) => void; onProgress?: (p: number) => void } = {};

vi.mock("@/lib/tools/ffmpeg-loader", () => ({
  runFFmpegTask: vi.fn(
    (
      task: (f: unknown) => Promise<unknown>,
      ctx: { onLog?: (line: string) => void; onProgress?: (p: number) => void } = {},
    ) => {
      lastCtx = ctx;
      return task({
        exec: mockExec,
        readFile: mockReadFile,
        deleteFile: mockDeleteFile,
      });
    },
  ),
  mountInputFile: mockMountInputFile,
  unmountInputFile: mockUnmountInputFile,
}));

const { mockSniffSampleRate } = vi.hoisted(() => ({ mockSniffSampleRate: vi.fn() }));

vi.mock("@/lib/tools/audio-decode", () => ({
  sniffSampleRate: mockSniffSampleRate,
  decodeAudioFile: vi.fn(),
}));

/*
  THE WEB AUDIO HALF NEEDS THREE SEAMS AND NOTHING ELSE. `changeAudioVolume` and
  `reverseAudio` are the real functions in every case below; only the decode, the
  worker-pool encoders and jsdom's missing `OfflineAudioContext` are stood in
  for. The encoders record the buffer they are handed, which is the only place
  the delivered channel count and rate can be observed — the whole subject of
  these cases.
*/
vi.mock("@/lib/workers/audio-client", () => ({
  encodeWav: vi.fn(async () => new Blob(["wav-data"], { type: "audio/wav" })),
  encodeMp3: vi.fn(async () => new Blob(["mp3-data"], { type: "audio/mpeg" })),
}));

vi.mock("@/lib/tools/audio-encode-mp3", () => ({
  MAX_MP3_SAMPLE_RATE: 48000,
  /*
    Faithful to `resampleForMp3` (audio-encode-mp3.ts:23-33) rather than a
    pass-through: it returns the buffer untouched at or below the ceiling and
    otherwise re-renders it at 48 kHz with at most two channels. The delivered
    rate is exactly what these cases are about, so a pass-through would hide the
    behaviour under test.
  */
  resampleForMp3: vi.fn(async (buffer: AudioBuffer) => {
    if (buffer.sampleRate <= 48000) return buffer;
    const channels = Math.min(buffer.numberOfChannels, 2);
    const length = Math.ceil(buffer.duration * 48000);
    const data: Float32Array[] = [];
    for (let ch = 0; ch < channels; ch++) data.push(new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate: 48000,
      duration: length / 48000,
      getChannelData: (ch: number) => data[ch],
    } as unknown as AudioBuffer;
  }),
}));

function MockOfflineAudioContext(channels: number, length: number, sampleRate: number) {
  return {
    createBuffer: (ch: number, len: number, rate: number) => {
      const data: Float32Array[] = [];
      for (let i = 0; i < ch; i++) data.push(new Float32Array(len));
      return {
        numberOfChannels: ch,
        length: len,
        sampleRate: rate,
        duration: len / rate,
        getChannelData: (i: number) => data[i],
      };
    },
    numberOfChannels: channels,
    length,
    sampleRate,
  };
}
vi.stubGlobal("OfflineAudioContext", MockOfflineAudioContext);

import {
  NORMALIZE_TARGETS,
  changeAudioVolume,
  foldToStereo,
  gainFromDb,
  loudnessMeasureArgs,
  mp3SafeSampleRate,
  correctionFor,
  normalizeArgs,
  normalizeAudio,
  outputSampleRateFor,
  parseInputDurationSeconds,
  parseLoudnessSummary,
  parseOutputDurationSeconds,
  parseOutputSampleRate,
  parseSourceSampleRate,
  peakOfChannels,
  removeSilence,
  reverseAudio,
  silenceRemoveFilter,
  singleGainFor,
} from "@/lib/tools/audio-effects";
import { MAX_MP3_SAMPLE_RATE } from "@/lib/tools/audio-pcm";
import { decodeAudioFile } from "@/lib/tools/audio-decode";
import { encodeMp3, encodeWav } from "@/lib/workers/audio-client";

const audio = () => new File(["a"], "episode-12.mp3", { type: "audio/mpeg" });

/** A decoded buffer with the samples the case actually cares about. */
function decoded(channelData: Float32Array[], sampleRate: number): AudioBuffer {
  const length = channelData[0]?.length ?? 0;
  return {
    numberOfChannels: channelData.length,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (ch: number) => channelData[ch],
  } as unknown as AudioBuffer;
}

/** What the encoder was handed: the shape it will actually write. */
function encoded(mock: typeof encodeMp3 | typeof encodeWav): {
  sampleRate: number;
  channels: number;
  data: Float32Array[];
} {
  const audio = vi.mocked(mock).mock.calls[0][0];
  const data =
    "channels" in audio
      ? audio.channels
      : Array.from({ length: audio.numberOfChannels }, (_, ch) => audio.getChannelData(ch));
  return { sampleRate: audio.sampleRate, channels: data.length, data };
}

/** Every argv this run handed to FFmpeg. */
const argvs = (): string[][] => mockExec.mock.calls.map((c) => c[0] as string[]);

/** The value that follows `flag` in an argv, or undefined. */
const valueAfter = (argv: string[], flag: string): string | undefined => {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
};

beforeEach(() => {
  vi.clearAllMocks();
  logBatches = [];
  lastCtx = {};
  mockSniffSampleRate.mockReturnValue(null);
  mockMountInputFile.mockImplementation((_f: unknown, _file: File, name: string) =>
    Promise.resolve(`/mnt-input/${name}`),
  );
  mockUnmountInputFile.mockResolvedValue(undefined);
  mockDeleteFile.mockResolvedValue(undefined);
  mockReadFile.mockResolvedValue(new Uint8Array([0x00, 0x01, 0x02]));
  mockExec.mockImplementation(async () => {
    for (const line of logBatches.shift() ?? []) lastCtx.onLog?.(line);
    return 0;
  });
});

describe("parseLoudnessSummary", () => {
  it("reads all four numbers, and the loudness threshold rather than the range one", () => {
    expect(parseLoudnessSummary(ROOMY_LOG)).toEqual({
      input_i: -16.8,
      input_thresh: -27,
      input_lra: 3.3,
      input_tp: -5.4,
    });
  });

  it("refuses a silent file, which measures at the gate with no peak", () => {
    expect(parseLoudnessSummary(SILENT_LOG)).toBeNull();
    // At the gate even when some dither gives it a peak.
    expect(parseLoudnessSummary(measureLog(44100, "-70.0", "0.0", "0.0", "-88.0"))).toBeNull();
  });

  it("returns null when the summary is missing or cut short", () => {
    expect(parseLoudnessSummary(["ffmpeg version 5.1.4", "Aborted()"])).toBeNull();
    expect(parseLoudnessSummary(ROOMY_LOG.slice(0, -2))).toBeNull();
  });
});

describe("singleGainFor", () => {
  const stats = { input_i: -20, input_tp: -6, input_lra: 5, input_thresh: -30 };

  it("is the distance to the target when the peaks have room", () => {
    expect(singleGainFor(stats, NORMALIZE_TARGETS.podcast)).toBe(4);
    expect(singleGainFor(stats, NORMALIZE_TARGETS.broadcast)).toBe(-3);
  });

  it("allows a peak exactly at the ceiling and refuses one past it", () => {
    expect(singleGainFor({ ...stats, input_tp: -5.5 }, NORMALIZE_TARGETS.podcast)).toBe(4);
    expect(singleGainFor({ ...stats, input_tp: -5.4 }, NORMALIZE_TARGETS.podcast)).toBeNull();
  });
});

describe("correctionFor", () => {
  const podcast = NORMALIZE_TARGETS.podcast;
  const stats = { input_i: -20, input_tp: -6, input_lra: 5, input_thresh: -30 };

  it("limits only up to 6 dB, and only when the range already meets the target", () => {
    expect(correctionFor(stats, podcast)).toBe("linear");
    // 4 dB of gain puts a 0.5 dBTP peak exactly 6 dB over the −1.5 ceiling.
    expect(correctionFor({ ...stats, input_tp: 0.5 }, podcast)).toBe("limited");
    expect(correctionFor({ ...stats, input_tp: 0.6 }, podcast)).toBe("dynamic");
    expect(correctionFor({ ...stats, input_tp: 0, input_lra: 11 }, podcast)).toBe("limited");
    // A limiter cannot narrow the range; loudnorm can.
    expect(correctionFor({ ...stats, input_tp: 0, input_lra: 11.1 }, podcast)).toBe("dynamic");
  });
});

describe("parseOutputSampleRate — what was WRITTEN, not what was read", () => {
  /*
    The exact complement of `parseSourceSampleRate`: that one stops AT the
    `Output #` bound, this one starts there. `removeSilence` passes no `-ar`, so
    on the MP3 arm FFmpeg picks a rate of its own — measured, 96 kHz and
    88.2 kHz sources both came back at 48 kHz — and the only way to say so is to
    read the line it printed.
  */
  const RESAMPLED_LOG = [
    "Input #0, wav, from 'in.wav':",
    "  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 96000 Hz, stereo, s16",
    "Output #0, mp3, to 'desilenced.mp3':",
    "  Stream #0:0: Audio: mp3, 48000 Hz, stereo, fltp, 192 kb/s",
  ];

  it("reads the OUTPUT stream's rate past the input line of the same shape", () => {
    expect(parseSourceSampleRate(RESAMPLED_LOG)).toBe(96000);
    expect(parseOutputSampleRate(RESAMPLED_LOG)).toBe(48000);
  });

  it("returns null when the log never reached an Output # section", () => {
    expect(parseOutputSampleRate(RESAMPLED_LOG.slice(0, 2))).toBeNull();
  });
});

describe("parseSourceSampleRate — input, never output", () => {
  it("reads the INPUT's rate, not the output line of the same shape", () => {
    expect(parseSourceSampleRate(ROOMY_LOG)).toBe(44100);
  });

  it("stops at Output #, so an unreadable input never borrows the output's rate", () => {
    const noInputLine = ROOMY_LOG.filter((l) => !l.includes("44100 Hz"));
    expect(noInputLine.some((l) => l.includes("48000 Hz"))).toBe(true);
    expect(parseSourceSampleRate(noInputLine)).toBeNull();
  });

  it("returns null when the log carries no audio stream line", () => {
    expect(parseSourceSampleRate(["ffmpeg version 5.1.4", "Aborted()"])).toBeNull();
  });

  it("rejects a rate outside the sane band", () => {
    expect(parseSourceSampleRate(["  Stream #0:0: Audio: pcm_s16le, 4 Hz, mono"])).toBeNull();
  });
});

describe("duration parsing — FFmpeg's own centiseconds", () => {
  it("reads the source duration from the Duration: header", () => {
    expect(parseInputDurationSeconds(SILENCE_LOG)).toBeCloseTo(5.5, 3);
  });

  it("reads the written duration from the LAST time= line", () => {
    // ffprobe said 3.50 on this very output; 3.49 is the resolution FFmpeg
    // reports at, which is why nothing rounds this to more than a tenth.
    expect(parseOutputDurationSeconds(SILENCE_LOG)).toBeCloseTo(3.49, 3);
  });

  it("floors a negative time= at zero instead of reporting negative audio", () => {
    expect(parseOutputDurationSeconds(["size=0kB time=-00:00:00.01 bitrate=N/A"])).toBe(0);
  });

  it("returns null when nothing was reported", () => {
    expect(parseInputDurationSeconds(["Aborted()"])).toBeNull();
    expect(parseOutputDurationSeconds(["Aborted()"])).toBeNull();
  });
});

describe("normaliser argv builders", () => {
  const podcast = NORMALIZE_TARGETS.podcast;
  const wav = ["-c:a", "pcm_s16le"];
  const roomy = { input_i: -16.8, input_tp: -5.4, input_lra: 3.3, input_thresh: -27 };
  const peaky = { input_i: -28.2, input_tp: -0.5, input_lra: 2.7, input_thresh: -38.2 };

  it("measuring writes nothing", () => {
    expect(loudnessMeasureArgs("/mnt-input/input.wav")).toEqual([
      "-i", "/mnt-input/input.wav",
      "-map", "0:a:0",
      "-vn",
      "-af", "ebur128=peak=true:framelog=verbose",
      "-f", "null", "-",
    ]);
  });

  it("applies one plain gain when the peaks have room", () => {
    const argv = normalizeArgs("/in.wav", "out.wav", podcast, roomy, 44100, wav);
    expect(valueAfter(argv, "-af")).toBe("volume=0.8dB");
  });

  it("holds a few dB of peaks down with a limiter at twice the SOURCE rate", () => {
    const close = { ...peaky, input_i: -20 };
    // 48 kHz is what MP3 will be written at; the limiter still works on 96 kHz × 2.
    const argv = normalizeArgs("/in.wav", "out.mp3", podcast, close, 48000, wav, 96000);
    expect(valueAfter(argv, "-af")).toBe(
      "volume=4dB,aresample=192000,alimiter=limit=0.8318:level=0:attack=5:release=50:latency=1",
    );
    expect(valueAfter(argv, "-ar")).toBe("48000");
  });

  it("hands loudnorm the measurement when one gain would break the ceiling", () => {
    const argv = normalizeArgs("/in.wav", "out.wav", podcast, peaky, 44100, wav);
    expect(valueAfter(argv, "-af")).toBe(
      "loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=-28.2:measured_LRA=2.7:measured_TP=-0.5:measured_thresh=-38.2",
    );
  });

  it("is loudnorm alone when nothing could be measured", () => {
    const argv = normalizeArgs("/in.wav", "out.wav", podcast, null, 48000, ["-c:a", "flac"]);
    expect(valueAfter(argv, "-af")).toBe("loudnorm=I=-16:TP=-1.5:LRA=11");
  });

  it("ALWAYS PINS -ar AND DROPS TAGS, as output options", () => {
    /*
      Without `-ar`, loudnorm writes 192 kHz (measured: 4.35x the bytes).
      Without `-map_metadata -1`, FFmpeg copies the title and artist through
      and the page's "tags are not carried over" is false.
    */
    for (const stats of [roomy, peaky, null]) {
      const argv = normalizeArgs("/in.wav", "out.wav", podcast, stats, 44100, wav);
      expect(valueAfter(argv, "-ar")).toBe("44100");
      expect(argv.indexOf("-ar")).toBeGreaterThan(argv.indexOf("-af"));
      expect(argv.indexOf("-ar")).toBeLessThan(argv.indexOf("-c:a"));
      expect(valueAfter(argv, "-map_metadata")).toBe("-1");
      expect(argv.indexOf("-map_metadata")).toBeGreaterThan(argv.indexOf("-i"));
    }
  });

  it("the three targets carry the numbers their publishers state", () => {
    expect(NORMALIZE_TARGETS.streaming).toMatchObject({ I: -14, TP: -1, LRA: 11 });
    expect(NORMALIZE_TARGETS.podcast).toMatchObject({ I: -16, TP: -1.5, LRA: 11 });
    expect(NORMALIZE_TARGETS.broadcast).toMatchObject({ I: -23, TP: -2, LRA: 7 });
  });
});

describe("mp3SafeSampleRate — the second half of the -ar trap", () => {
  it("snaps a rate libmp3lame refuses to one it takes", () => {
    // MEASURED: `-ar 96000 -c:a libmp3lame` → EXIT 1,
    // "[libmp3lame] Specified sample rate 96000 is not supported".
    expect(mp3SafeSampleRate(96000)).toBe(48000);
    expect(mp3SafeSampleRate(88200)).toBe(48000);
  });

  it("rounds UP, so an odd rate keeps its bandwidth instead of losing it", () => {
    // 37 800 sits between 32 000 and 44 100 and is nearer to 32 000 — which is
    // exactly why "nearest" is the wrong rule: it would silently cut everything
    // above 16 kHz to save bytes nobody asked to save.
    expect(mp3SafeSampleRate(37800)).toBe(44100);
    expect(mp3SafeSampleRate(11026)).toBe(12000);
  });

  it("leaves the rates MP3 can already carry alone", () => {
    for (const rate of [8000, 22050, 32000, 44100, 48000]) {
      expect(mp3SafeSampleRate(rate)).toBe(rate);
    }
  });

  it("only MP3 is constrained — WAV and FLAC keep the source rate", () => {
    // MEASURED: `-ar 96000` exits 0 for both pcm_s16le and flac.
    expect(outputSampleRateFor("wav", 96000)).toBe(96000);
    expect(outputSampleRateFor("flac", 96000)).toBe(96000);
    expect(outputSampleRateFor("mp3", 96000)).toBe(48000);
  });
});

describe("silenceRemoveFilter", () => {
  it('"ends" reverses twice so the tail gets the head detector', () => {
    // MEASURED on the 5.500 s fixture: 3.50 s out, i.e. both outer stretches
    // gone and the 1.5 s middle gap kept.
    expect(silenceRemoveFilter({ mode: "ends", thresholdDb: -50, minGapSeconds: 0.5 })).toBe(
      "silenceremove=start_periods=1:start_threshold=-50dB:start_duration=0,areverse," +
        "silenceremove=start_periods=1:start_threshold=-50dB:start_duration=0,areverse",
    );
  });

  it('"all" removes every gap over the minimum', () => {
    // MEASURED on the same fixture: 2.04 s out.
    expect(silenceRemoveFilter({ mode: "all", thresholdDb: -50, minGapSeconds: 0.5 })).toBe(
      "silenceremove=stop_periods=-1:stop_duration=0.5:stop_threshold=-50dB",
    );
  });

  it("refuses a positive threshold, which would delete the whole file", () => {
    const filter = silenceRemoveFilter({ mode: "all", thresholdDb: 6, minGapSeconds: 0.5 });
    expect(filter).toContain("stop_threshold=0dB");
  });

  it("never pastes NaN into the filtergraph", () => {
    const filter = silenceRemoveFilter({
      mode: "all",
      thresholdDb: Number.NaN,
      minGapSeconds: Number.NaN,
    });
    expect(filter).not.toContain("NaN");
    expect(filter).toBe("silenceremove=stop_periods=-1:stop_duration=0.5:stop_threshold=-50dB");
  });
});

describe("normalizeAudio — what the run actually did", () => {
  it("measures, then applies one gain at the source's rate", async () => {
    logBatches = [ROOMY_LOG, []];

    const result = await normalizeAudio(audio(), { target: "podcast", format: "wav" });

    expect(argvs()).toHaveLength(2);
    expect(argvs()[0]).toEqual(loudnessMeasureArgs("/mnt-input/input.mp3"));
    expect(valueAfter(argvs()[1], "-af")).toBe("volume=0.8dB");
    expect(valueAfter(argvs()[1], "-ar")).toBe("44100");
    expect(result.sampleRate).toBe(44100);
    expect(result.twoPass).toBe(true);
    expect(result.measured).toMatchObject({ input_i: -16.8 });
    expect(result.normalizationType).toBe("linear");
    expect(result.warnings).toBeUndefined();
    expect(result.fileName).toBe("episode-12-normalized.wav");
  });

  it("says so when the level had to vary across the file", async () => {
    logBatches = [PEAKY_LOG, []];

    const result = await normalizeAudio(audio(), { target: "podcast", format: "wav" });

    expect(valueAfter(argvs()[1], "-af")).toContain("loudnorm=");
    expect(result.normalizationType).toBe("dynamic");
    expect(result.warnings?.join(" ")).toContain("adjusted across the file");
    expect(result.warnings?.join(" ")).toContain("-1.5 dBTP");
  });

  it("reads only the measuring run, never what the second run prints", async () => {
    logBatches = [ROOMY_LOG, PEAKY_LOG];
    const result = await normalizeAudio(audio(), { target: "podcast", format: "wav" });
    expect(result.measured?.input_i).toBe(-16.8);
  });

  it("still normalises a file it could not measure, and says so", async () => {
    logBatches = [SILENT_LOG, []];

    const result = await normalizeAudio(audio(), { target: "podcast", format: "wav" });

    expect(result.twoPass).toBe(false);
    expect(result.measured).toBeNull();
    expect(result.normalizationType).toBeNull();
    expect(argvs()[1].join(" ")).not.toContain("measured_I=");
    expect(valueAfter(argvs()[1], "-ar")).toBe("44100");
    expect(result.warnings?.[0]).toContain("could not be measured");
  });

  it("carries on when measuring exits non-zero", async () => {
    mockExec.mockImplementationOnce(async () => 1).mockImplementationOnce(async () => 0);

    const result = await normalizeAudio(audio(), { target: "streaming", format: "wav" });

    expect(result.twoPass).toBe(false);
    // Nothing was read from that log, so the rate falls back to 44 100.
    expect(valueAfter(argvs()[1], "-ar")).toBe("44100");
  });

  it("moves a 96 kHz source to a rate MP3 can carry, and discloses it", async () => {
    // The log and the sniff AGREE here — the fixture is coherent, unlike the
    // version of this case that fed a 96 kHz sniff alongside a 44.1 kHz log and
    // passed only because the sniff outranked FFmpeg.
    mockSniffSampleRate.mockReturnValue(96000);
    logBatches = [measureLog(96000, "-20.0", "-30.0", "3.0", "-6.0"), []];

    const result = await normalizeAudio(audio(), {
      target: "broadcast",
      format: "mp3",
      bitrate: 256,
    });

    expect(valueAfter(argvs()[1], "-ar")).toBe("48000");
    expect(valueAfter(argvs()[1], "-b:a")).toBe("256k");
    expect(result.sampleRate).toBe(48000);
    expect(result.warnings?.join(" ")).toContain("48.0 kHz");
    // And the rule is named correctly. `mp3SafeSampleRate` rounds UP — a
    // 37 800 Hz source is written at 44 100 while the NEAREST carriable rate is
    // 32 000 — so the sentence must not say "nearest".
    expect(result.warnings?.join(" ")).not.toContain("nearest one it can");
    expect(result.warnings?.join(" ")).toContain("rounded UP");
  });

  it("PREFERS FFMPEG'S OWN STREAM LINE OVER THE HEADER SNIFF when they disagree", async () => {
    /*
      MEASURED on a real HE-AAC ADTS file (`afconvert -f adts -d aach@44100`):
      `sniffSampleRate` returns 22050, because the SBR core rate is all ADTS
      carries, while FFmpeg — which has demuxed AND decoded by the time that log exists — prints `Audio: aac (HE-AAC), 44100 Hz`. Pinning the sniff
      wrote a half-rate file and threw away the whole reconstructed band above
      11 kHz, silently, under a panel saying the source rate was pinned. `-ar`
      is about the stream being filtered, so FFmpeg's answer wins.
    */
    mockSniffSampleRate.mockReturnValue(22050);
    logBatches = [ROOMY_LOG, []];

    const result = await normalizeAudio(audio(), { target: "podcast", format: "wav" });

    expect(valueAfter(argvs()[1], "-ar")).toBe("44100");
    expect(result.sampleRate).toBe(44100);
  });

  it("still falls back to the sniff when the log carries no input stream line", async () => {
    // The moov-at-the-end MP4 the header comment cites: the log parse returns
    // null, so the order stops mattering and the sniff is what covers it.
    mockSniffSampleRate.mockReturnValue(32000);
    logBatches = [ROOMY_LOG.filter((l) => !l.includes("44100 Hz")), []];

    const result = await normalizeAudio(audio(), { target: "podcast", format: "wav" });

    expect(valueAfter(argvs()[1], "-ar")).toBe("32000");
    expect(result.sampleRate).toBe(32000);
  });

  it("throws when writing fails, and still unmounts", async () => {
    mockExec.mockImplementationOnce(async () => 0).mockImplementationOnce(async () => 1);

    await expect(normalizeAudio(audio(), { target: "podcast", format: "wav" })).rejects.toThrow(
      /Could not normalise/,
    );
    expect(mockUnmountInputFile).toHaveBeenCalled();
  });

  it("reports progress across BOTH passes instead of filling the bar twice", async () => {
    logBatches = [ROOMY_LOG, []];
    const seen: number[] = [];
    let call = 0;
    mockExec.mockImplementation(async () => {
      for (const line of logBatches.shift() ?? []) lastCtx.onLog?.(line);
      // Each exec reports 0-100 for itself; the module has to band them.
      lastCtx.onProgress?.(100);
      call++;
      return 0;
    });

    await normalizeAudio(audio(), { target: "podcast", format: "wav" }, { onProgress: (p) => seen.push(p) });

    expect(call).toBe(2);
    expect(seen).toEqual([25, 100]);
  });
});

describe("removeSilence — the durations it reports", () => {
  it("reads both durations off the log and reports the difference", async () => {
    logBatches = [SILENCE_LOG];

    const result = await removeSilence(audio(), {
      mode: "ends",
      thresholdDb: -50,
      minGapSeconds: 0.5,
      format: "wav",
    });

    expect(result.originalSeconds).toBeCloseTo(5.5, 2);
    expect(result.newSeconds).toBeCloseTo(3.49, 2);
    expect(result.removedSeconds).toBeCloseTo(2.01, 2);
    expect(result.fileName).toBe("episode-12-silence-removed.wav");
    // Both rates read back, both 44 100, so nothing to say about them.
    expect(result.sourceSampleRate).toBe(44100);
    expect(result.sampleRate).toBe(44100);
    expect(result.warnings).toBeUndefined();
  });

  it("STRIPS METADATA, because the page says tags are not carried over", () => {
    // Same measurement as the loudnorm arm: without this flag an ID3 title and
    // artist survived `silenceremove` intact while the drawer said they had not.
    return removeSilence(audio(), {
      mode: "ends",
      thresholdDb: -50,
      minGapSeconds: 0.5,
      format: "mp3",
    }).then(() => {
      expect(valueAfter(argvs()[0], "-map_metadata")).toBe("-1");
    });
  });

  it("SAYS SO when the MP3 encoder picked a rate the source did not have", async () => {
    /*
      MEASURED against the shipped core: a 96 kHz WAV through this exact argv
      comes back as a 48 kHz MP3, EXIT 0, in both silence modes — 88.2 kHz too —
      while the WAV and FLAC arms keep the source rate. No `-ar` is passed, which
      is a true statement about the argv and NOT the same statement as "nothing
      is resampled". The rate is read back off the run rather than assumed.
    */
    logBatches = [
      [
        "  Duration: 00:00:03.50, bitrate: 3072 kb/s",
        "  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 96000 Hz, stereo, s16",
        "Output #0, mp3, to 'desilenced.mp3':",
        "  Stream #0:0: Audio: mp3, 48000 Hz, stereo, fltp, 192 kb/s",
        "size=      25kB time=00:00:01.50 bitrate= 192.0kbits/s speed= 90x",
      ],
    ];

    const result = await removeSilence(audio(), {
      mode: "ends",
      thresholdDb: -50,
      minGapSeconds: 0.5,
      format: "mp3",
    });

    expect(result.sourceSampleRate).toBe(96000);
    expect(result.sampleRate).toBe(48000);
    expect(result.warnings?.join(" ")).toContain("Written at 48.0 kHz, not the source's 96.0 kHz");
  });

  it("stays quiet about the rate when the log did not report both", async () => {
    // A log this parser cannot follow must produce no rate claim at all, not a
    // guess and not a warning about a change nobody observed.
    logBatches = [
      [
        "  Duration: 00:00:05.50, bitrate: 1411 kb/s",
        "size=     603kB time=00:00:03.49 bitrate=1411.4kbits/s speed= 556x",
      ],
    ];

    const result = await removeSilence(audio(), {
      mode: "ends",
      thresholdDb: -50,
      minGapSeconds: 0.5,
      format: "mp3",
    });

    expect(result.sourceSampleRate).toBeNull();
    expect(result.sampleRate).toBeNull();
    expect(result.warnings).toBeUndefined();
  });

  it("does NOT pin -ar: silenceremove was measured to preserve the source rate", () => {
    // Guard against someone "fixing" this the way loudnorm had to be fixed.
    // Documented measurement: 44 100 Hz in, 44 100 Hz out.
    return removeSilence(audio(), {
      mode: "all",
      thresholdDb: -40,
      minGapSeconds: 1,
      format: "wav",
    }).then(() => {
      expect(argvs()[0]).not.toContain("-ar");
      expect(valueAfter(argvs()[0], "-af")).toBe(
        "silenceremove=stop_periods=-1:stop_duration=1:stop_threshold=-40dB",
      );
    });
  });

  it("says so when nothing was removed rather than claiming a saving", async () => {
    logBatches = [
      [
        "  Duration: 00:00:05.50, bitrate: 1411 kb/s",
        "size=     950kB time=00:00:05.50 bitrate=1411.4kbits/s speed= 556x",
      ],
    ];

    const result = await removeSilence(audio(), {
      mode: "ends",
      thresholdDb: -60,
      minGapSeconds: 0.5,
      format: "wav",
    });

    expect(result.removedSeconds).toBe(0);
    expect(result.warnings?.[0]).toContain("Nothing was removed");
  });

  it("never reports a negative removal", async () => {
    // MP3 encoder padding really does make the output slightly LONGER than the
    // source when nothing is cut (measured: 2.09 s out of a 2.04 s input).
    logBatches = [
      [
        "  Duration: 00:00:02.04, bitrate: 192 kb/s",
        "size=      50kB time=00:00:02.09 bitrate= 196.9kbits/s speed= 112x",
      ],
    ];

    const result = await removeSilence(audio(), {
      mode: "ends",
      thresholdDb: -50,
      minGapSeconds: 0.5,
      format: "mp3",
    });

    expect(result.removedSeconds).toBe(0);
  });
});

describe("the Web Audio half — the sample maths, without a decoder", () => {
  it("0 dB is exactly the identity, not almost", () => {
    expect(gainFromDb(0)).toBe(1);
  });

  it("converts decibels the way the encoders will hear them", () => {
    expect(gainFromDb(6)).toBeCloseTo(1.9953, 4);
    expect(gainFromDb(-6)).toBeCloseTo(0.5012, 4);
    expect(gainFromDb(20)).toBeCloseTo(10, 6);
  });

  it("refuses a non-number rather than scaling every sample by NaN", () => {
    expect(gainFromDb(Number.NaN)).toBe(1);
  });

  it("finds the loudest sample across every channel, sign-blind", () => {
    expect(
      peakOfChannels([new Float32Array([0.1, -0.9]), new Float32Array([0.4, 0.2])]),
    ).toBeCloseTo(0.9, 6);
    expect(peakOfChannels([new Float32Array(0)])).toBe(0);
  });

});

describe("foldToStereo — the encoder's fold, done where the page can see it", () => {
  /*
    A DELIBERATE DUPLICATE of `toStereoFloats` (audio-pcm.ts), so the arithmetic
    is pinned here against the arithmetic that file documents: extra channels
    summed into BOTH L and R at Math.SQRT1_2, and the whole pair divided by its
    own peak only when that peak exceeds unity.
  */
  it("passes mono and stereo through without touching them", () => {
    const l = new Float32Array([0.5, -0.25]);
    const r = new Float32Array([0.1, 0.2]);
    expect(foldToStereo([l])).toMatchObject({ channels: [l], scale: 1 });
    expect(foldToStereo([l, r])).toMatchObject({ channels: [l, r], scale: 1 });
    expect(foldToStereo([l, r]).foldPeak).toBeCloseTo(0.5, 6);
  });

  it("sums the extra channels at −3 dB into both sides", () => {
    const fold = foldToStereo([
      new Float32Array([0.1]),
      new Float32Array([0.2]),
      new Float32Array([0.4]),
    ]);
    expect(fold.channels).toHaveLength(2);
    expect(fold.channels[0][0]).toBeCloseTo(0.1 + 0.4 * Math.SQRT1_2, 5);
    expect(fold.channels[1][0]).toBeCloseTo(0.2 + 0.4 * Math.SQRT1_2, 5);
    expect(fold.scale).toBe(1);
  });

  it("SCALES THE WHOLE MIX when the sum crosses unity — at any gain", () => {
    /*
      The case the old code could not see: six channels at 0.5 are every one of
      them a long way under full scale, and their fold passes unity. Nothing
      here is a clip — it is a uniform divide applied to the delivered file, and
      it happens on a run that asked for no gain change at all.
    */
    const six = Array.from({ length: 6 }, () => new Float32Array([0.5]));
    const fold = foldToStereo(six);

    // ITU-R BS.775 (audio-pcm.ts STEREO_FOLD): a side is its front + the
    // centre + its OWN surround at -3 dB, LFE dropped — 0.5 + 2 x 0.5 x
    // SQRT1_2 = 1.2071, ~1.6 dB the encoder takes back out of a mix whose
    // loudest sample was 0.5. (Under the pre-2026-11-11 fold, every extra into
    // both sides, this read 1.9142.)
    const expectedPeak = 0.5 + 2 * 0.5 * Math.SQRT1_2;
    expect(expectedPeak).toBeCloseTo(1.2071, 4);
    expect(fold.foldPeak).toBeCloseTo(expectedPeak, 5);
    expect(fold.scale).toBeCloseTo(1 / expectedPeak, 6);
    expect(fold.channels[0][0]).toBeCloseTo(1, 5);
  });
});

describe("changeAudioVolume — the run, not the arithmetic around it", () => {
  it("multiplies every sample and leaves the caller's decoded buffer alone", async () => {
    const left = new Float32Array([0.4, -0.2]);
    const right = new Float32Array([0.1, 0.3]);
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded([left, right], 44100));

    const result = await changeAudioVolume(audio(), { gainDb: 6, format: "wav" });

    const out = encoded(encodeWav);
    expect(out.data[0][0]).toBeCloseTo(0.4 * gainFromDb(6), 5);
    expect(out.data[1][1]).toBeCloseTo(0.3 * gainFromDb(6), 5);
    // The decoded buffer belongs to the caller — a waveform redraw or a second
    // run at another gain still holds it. `.slice()` is what keeps it intact.
    expect(left[0]).toBeCloseTo(0.4, 6);
    expect(result.peakBefore).toBeCloseTo(0.4, 6);
    expect(result.peakAfter).toBeCloseTo(0.4 * gainFromDb(6), 5);
    expect(result.clipped).toBe(false);
    expect(result.warnings).toBeUndefined();
  });

  it("reports a boost past full scale rather than quietly limiting it", async () => {
    vi.mocked(decodeAudioFile).mockResolvedValue(
      decoded([new Float32Array([0.8, -0.8])], 44100),
    );

    const result = await changeAudioVolume(audio(), { gainDb: 6, format: "wav" });

    expect(result.peakAfter).toBeCloseTo(0.8 * gainFromDb(6), 5);
    expect(result.peakAfter).toBeGreaterThan(1);
    expect(result.clipped).toBe(true);
    expect(result.warnings?.join(" ")).toContain("above the 0 dBFS ceiling");
  });

  it("FOLDS A 5.1 SOURCE ITSELF ON THE MP3 ARM, AND SAYS WHAT THAT COST", async () => {
    /*
      The defect this whole path exists to close. Six channels at 0.5 fold past
      unity (1.207), so the encoder divided the WHOLE mix down — on a run requesting
      0 dB — while the page measured its peak on the six pre-fold channels,
      reported "Clipping: No", raised nothing, and printed "Channels & rate
      UNCHANGED" over a stereo download. Every one of those is now derived from
      the samples the encoder is actually handed.
    */
    const six = Array.from({ length: 6 }, () => new Float32Array([0.5, -0.5]));
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded(six, 44100));

    const result = await changeAudioVolume(audio(), { gainDb: 0, format: "mp3" });

    expect(encoded(encodeMp3).channels).toBe(2);
    expect(result.sourceChannels).toBe(6);
    expect(result.channels).toBe(2);
    expect(result.foldedToStereo).toBe(true);
    expect(result.foldScale).toBeLessThan(1);
    // The delivered peak, which is what the file actually holds.
    expect(result.peakAfter).toBeCloseTo(1, 4);
    // And the level the fold reached, which is why it had to be pulled back.
    expect(result.peakProduced).toBeCloseTo(0.5 + 2 * 0.5 * Math.SQRT1_2, 4);
    expect(result.clipped).toBe(true);
    expect(result.warnings?.join(" ")).toContain("folded into stereo");
    expect(result.warnings?.join(" ")).toContain("scaled down by");
  });

  it("says the channels moved even when the fold did NOT have to be scaled", async () => {
    // Six quiet channels fold to 0.30, under unity, so no level change — but
    // four channels still stopped existing, and "UNCHANGED" is still false.
    const six = Array.from({ length: 6 }, () => new Float32Array([0.125, -0.125]));
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded(six, 44100));

    const result = await changeAudioVolume(audio(), { gainDb: 0, format: "mp3" });

    expect(result.foldedToStereo).toBe(true);
    expect(result.foldScale).toBe(1);
    expect(result.clipped).toBe(false);
    expect(result.warnings?.join(" ")).toContain("folded into stereo");
    expect(result.warnings?.join(" ")).not.toContain("scaled down by");
  });

  it("reports the 48 kHz ceiling a 96 kHz MP3 export runs into", async () => {
    vi.mocked(decodeAudioFile).mockResolvedValue(
      decoded([new Float32Array([0.3]), new Float32Array([0.3])], 96000),
    );

    const result = await changeAudioVolume(audio(), { gainDb: -3, format: "mp3" });

    expect(result.sourceSampleRate).toBe(96000);
    expect(result.sampleRate).toBe(MAX_MP3_SAMPLE_RATE);
    expect(result.warnings?.join(" ")).toContain("Written at 48.0 kHz, not the source's 96.0 kHz");
  });

  it("keeps every channel and the source rate on the WAV arm, and says so", async () => {
    const six = Array.from({ length: 6 }, () => new Float32Array([0.5, -0.5]));
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded(six, 96000));

    const result = await changeAudioVolume(audio(), { gainDb: -3, format: "wav" });

    expect(encoded(encodeWav)).toMatchObject({ channels: 6, sampleRate: 96000 });
    expect(result.channels).toBe(6);
    expect(result.sampleRate).toBe(96000);
    expect(result.foldedToStereo).toBe(false);
    expect(result.warnings).toBeUndefined();
  });
});

describe("reverseAudio — the samples, backwards", () => {
  it("hands the encoder the source samples in the opposite order", async () => {
    const left = new Float32Array([1, 2, 3, 4]);
    const right = new Float32Array([5, 6, 7, 8]);
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded([left, right], 44100));

    const result = await reverseAudio(audio(), { format: "wav" });

    const out = encoded(encodeWav);
    expect(Array.from(out.data[0])).toEqual([4, 3, 2, 1]);
    expect(Array.from(out.data[1])).toEqual([8, 7, 6, 5]);
    expect(out.sampleRate).toBe(44100);
    expect(result.fileName).toBe("episode-12-reversed.wav");
    expect(result.warnings).toBeUndefined();
  });

  it("carries channel count and rate through untouched on WAV — the claim, tested", async () => {
    const six = Array.from({ length: 6 }, () => new Float32Array([0.2, -0.2]));
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded(six, 96000));

    const result = await reverseAudio(audio(), { format: "wav" });

    expect(result).toMatchObject({
      channels: 6,
      sampleRate: 96000,
      sourceChannels: 6,
      sourceSampleRate: 96000,
      foldedToStereo: false,
    });
    expect(result.warnings).toBeUndefined();
  });

  it("STOPS CLAIMING UNCHANGED on the MP3 arm, where both really do move", async () => {
    // The page said "Channels & rate — UNCHANGED" and returned no `warnings`
    // field at all over exactly this run.
    const six = Array.from({ length: 6 }, () => new Float32Array([0.2, -0.2]));
    vi.mocked(decodeAudioFile).mockResolvedValue(decoded(six, 96000));

    const result = await reverseAudio(audio(), { format: "mp3" });

    expect(result.channels).toBe(2);
    expect(result.sampleRate).toBe(MAX_MP3_SAMPLE_RATE);
    expect(result.foldedToStereo).toBe(true);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings?.join(" ")).toContain("folded into stereo");
    expect(result.warnings?.join(" ")).toContain("Written at 48.0 kHz");
  });
});
