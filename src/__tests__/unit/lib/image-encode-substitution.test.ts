import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/*
  What the image client promises about a pool job: the format that comes back is
  the format that was asked for, and the memory a job declares is something the
  client can stand behind. A canvas asked for a type it cannot write silently
  writes PNG, so the worker reports what the encoder really wrote and the client
  refuses a mismatch. `image-worker.test.ts` covers the worker's half.
*/

// ── the worker path (lib/workers/image-client.ts) ────────────────

/**
 * The pool, replaced by one that answers with a crafted job result. The real
 * worker names `mime` from the Blob the encoder returned, so "the browser
 * substituted PNG" is exactly a result whose mime is image/png.
 */
const runJob = vi.fn();
vi.mock("@/lib/workers/pool", () => ({
  WorkerPool: class {
    run(...args: unknown[]) {
      return runJob(...args);
    }
  },
  /*
    image-client.ts reads these two to size the pool (`imagePoolCeiling`), so
    the mock has to carry them or the module throws on import rather than
    running the path under test. The budget returned here is the real module's
    no-`deviceMemory` fallback — a quarter of an assumed 4 GB — which is what
    jsdom would produce anyway, so the ceiling resolves to the default 4 and
    these tests stay about encode substitution rather than about pool sizing.
  */
  DEFAULT_MAX_WORKERS: 4,
  memoryBudgetBytes: () => 1024 ** 3,
}));

function stubWorkerPipeline() {
  vi.stubGlobal("Worker", function Worker() {});
  vi.stubGlobal("OffscreenCanvas", function OffscreenCanvas() {});
  vi.stubGlobal("createImageBitmap", () => Promise.resolve());
}

function pngFile(): File {
  return new File([new Uint8Array(64)], "logo.png", { type: "image/png" });
}

describe("convertImage (worker) — the requested format is verified, not assumed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubWorkerPipeline();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refuses a result the encoder wrote as PNG under a WebP request", async () => {
    runJob.mockResolvedValue({
      kind: "blob",
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer,
      mime: "image/png",
      ext: "png",
      width: 320,
      height: 240,
    });
    const { convertImage } = await import("@/lib/workers/image-client");

    await expect(
      convertImage(pngFile(), { targetFormat: "webp", quality: 0.9 }),
    ).rejects.toThrow("This browser cannot write WEBP images.");
  });

  it("passes a result the encoder really wrote as WebP", async () => {
    runJob.mockResolvedValue({
      kind: "blob",
      bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]).buffer,
      mime: "image/webp",
      ext: "webp",
      width: 320,
      height: 240,
    });
    const { convertImage } = await import("@/lib/workers/image-client");

    const result = await convertImage(pngFile(), { targetFormat: "webp", quality: 0.9 });

    expect(result.fileName).toBe("logo.webp");
    expect(result.blob.type).toBe("image/webp");
  });
});

// ── the admission-control declaration ────────────────────────────

describe("optimisePng — the memory it declares does not pretend to know the pixels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubWorkerPipeline();
    runJob.mockResolvedValue({
      kind: "png",
      bytes: new Uint8Array(8).buffer,
      width: 1200,
      height: 630,
      identical: false,
      level: 2,
      colourBefore: "RGB/8",
      colourAfter: "RGB/8",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Same name and type, two very different pixel counts behind them. */
  function pngOfSize(bytes: number): File {
    const file = new File([new Uint8Array(8)], "shot.png", { type: "image/png" });
    Object.defineProperty(file, "size", { value: bytes });
    return file;
  }

  async function declaredBytesFor(size: number): Promise<number> {
    const { optimisePng } = await import("@/lib/workers/image-client");
    await optimisePng(pngOfSize(size), { level: 2, optimiseAlpha: false });
    return (runJob.mock.calls.at(-1)?.[1] as { memoryBytes: number }).memoryBytes;
  }

  it("charges the same for a 3 KB icon and a 5 MB export", async () => {
    /*
      Bytes cannot tell you pixels. Every real PNG in this repo runs
      0.017–0.227 bytes per pixel, and a flat-colour export is lower still —
      so the estimate this replaced (file.size × 16, from an assumed "1.5
      bytes per pixel") under-counted a 3840×2160 screenshot by 4.2×: 40 MB
      declared against 168 MB MEASURED. A number that moves with the file
      size is the thing being ruled out here, not its exact value.
    */
    const small = await declaredBytesFor(3 * 1024);
    const large = await declaredBytesFor(5 * 1024 * 1024);

    expect(small).toBe(large);
  });

  it("declares the ceiling the engine enforces, at the measured ratio", async () => {
    // 48 MB of decoded raster is what png-optimise.ts admits; ≈8× is the
    // MEASURED heap-to-raster ratio (298 MB on a 34.3 MB raster).
    expect(await declaredBytesFor(171_221)).toBe(48_000_000 * 8);
  });
});

/*
  THE OTHER HALF OF THE SPLIT — compress and resize FOLLOW the encoder.

  convert refuses a substitution because the format there is the user's
  explicit choice. The compressor and the resizer never asked the user: they
  pick an alpha-safe default themselves (WebP for a transparent source, PNG for
  a resized PNG), so refusing would fail a request nobody made. The honest
  answer is to name the file for what is really in it.

  Both of these are the MAIN-THREAD mirrors, which run when the browser has no
  OffscreenCanvas — and a browser old enough to lack it is exactly a browser
  old enough to lack WebP encoding, so this is the reachable pairing, not a
  contrived one.
*/
