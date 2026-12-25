import { heicImageWarning, tiffPageWarning } from "./image-frames";
import { encodePageForPdf, type PreparedPage } from "./pdf-page-encode";
import { openTiff, type TiffDocument } from "./tiff";

/**
 * HEIC and TIFF: the two picture formats Chromium cannot open itself.
 *
 * Runs in workers/raster.worker.ts, and on the page only where there are no
 * workers (jsdom). Callers want `decodeRaster` from workers/raster-client.ts,
 * which picks. Nothing here may touch the DOM outside `runClassicScript`.
 */

/** A HEIC or TIFF decoded here, as pixels, plus the same kind of notices. */
export interface DecodedRaster {
  pixels: ImageData;
  warnings: string[];
}

export type RasterKind = "heic" | "tiff";

/**
 * The slice of libheif-js's high-level binding this file drives. Declared by
 * hand because the library is reached through a runtime-computed URL and has
 * no static type here — TypeScript cannot know which file will answer it.
 *
 * `display` is callback-shaped rather than promise-shaped, and it hands back
 * null on a decode failure instead of throwing.
 */
interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  display(into: ImageData, done: (out: ImageData | null) => void): void;
  free(): void;
}
interface HeifDecoderInstance {
  /**
   * The wasm pointer to this decoder's `heif_context`. Public in the shipped
   * binding (`Wr = function(){ this.decoder = null }`) and the only handle on
   * the allocation — see the leak note on `decodeHeic`.
   */
  decoder: number | null;
  decode(bytes: Uint8Array): HeifImage[];
}
interface HeifDecoderCtor {
  new (): HeifDecoderInstance;
}
interface LibheifModule {
  HeifDecoder: HeifDecoderCtor;
  heif_context_free(context: number | null): void;
}
/** Emscripten module factory. Resolves once the wasm is instantiated. */
type LibheifFactory = (options: { wasmBinary: ArrayBuffer }) => Promise<LibheifModule>;

/**
 * Same-origin URL of a vendored third-party library, prefixed the way every
 * other self-hosted asset in this app is (see workers/image-client.ts).
 *
 * THIS FUNCTION IS LOAD-BEARING — see the twin in lib/tools/audio-pcm.ts.
 * Folding it into a plain template literal at the call site would give the
 * bundler a resolvable string constant and it would inline the library again,
 * which is precisely what must not happen.
 */
function vendorUrl(name: string, attempt = 0): string {
  const base = `${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/vendor/${name}`;
  // A failed fetch is remembered — per specifier by the module map for the
  // `import()` twin in audio-pcm.ts, and by the HTTP cache for the script tag
  // and `fetch` here — so a retry of the identical URL can resolve to the
  // failure without a request. The query string makes the retry a new URL.
  return attempt === 0 ? base : `${base}?retry=${attempt}`;
}


/** Run a script in the global scope: a tag on the page, `importScripts` in a worker. */
async function runClassicScript(url: string): Promise<void> {
  const worker = globalThis as { importScripts?: (url: string) => void };
  try {
    if (typeof worker.importScripts === "function") {
      worker.importScripts(url);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = () => resolve();
      script.onerror = reject;
      document.head.appendChild(script);
    });
  } catch {
    throw new Error("Could not load the HEIC decoder");
  }
}

/** Memoised so a batch of HEICs shares one fetch of the 1.4 MB decoder. */
let libheifModule: Promise<LibheifModule> | null = null;
/** How many times loading has been attempted; see vendorUrl's `attempt`. */
let libheifAttempts = 0;

/**
 * Fetch libheif-js from `/vendor/` instead of bundling it.
 *
 * WHY VENDORED: libheif and libde265 are LGPL. An LGPL library stays under its
 * own terms only while it remains replaceable — someone must be able to drop
 * in their own build of the decoder and have this app use it. Minified into a
 * Next client chunk it is not replaceable, so `npm run copy:wasm` copies
 * upstream's `libheif-wasm/libheif.js` and `libheif-wasm/libheif.wasm`
 * byte-for-byte into `public/vendor/` and this loads them at first HEIC.
 *
 * WHY TWO FILES AND NOT THE ONE-FILE BUNDLE: libheif-js also publishes
 * `libheif-bundle.mjs`, which is this same wasm base64'd inside the glue.
 * Measured 2026-09-12: 1,989,119 B raw / 696,990 B gzipped against
 * 1,513,632 B / 497,826 B for the pair — the convenience of one file costs
 * 199,164 bytes on the wire, all of it base64 padding, for no capability. The
 * two files are siblings in `/vendor/` and both are replaceable, which is what
 * the licence needs.
 *
 * WHY A SCRIPT TAG AND NOT `import()`: this is the one place the twin in
 * lib/tools/audio-pcm.ts could not be copied. heic2any's UMD had an explicit
 * global branch (`global.heic2any = factory()`), so importing it for its side
 * effect and reading the global worked. libheif-js's UMD tail does only
 * `module.exports` / AMD `define` over a top-level `var libheif`, which in an
 * ES module is module-scoped and unreachable: measured, `import()` yields an
 * empty namespace AND leaves `globalThis.libheif` undefined. A classic script
 * gets the sloppy-mode global, and — like the computed specifier it replaces —
 * a runtime-built `src` is something no bundler can inline.
 *
 * WHY WE HAND IT THE WASM — and the reason is not the one you would guess.
 * It is not about URL resolution: this build has ASYNC WASM COMPILATION OFF, so
 * left alone the glue tries to read its binary SYNCHRONOUSLY, which no browser
 * permits. Measured: it never issues a request for `libheif.wasm` at all, it
 * aborts with "sync fetching of the wasm failed: you can preload it to
 * Module['wasmBinary'] manually". Supplying `wasmBinary` is therefore
 * REQUIRED, not an optimisation — it is what the package's own Node entrypoint
 * does too. The happy side effect is that the URL is ours, so the tesseract
 * sibling-resolution trap has nothing to bite.
 *
 * The worker that runs this (workers/raster.worker.ts) is a CLASSIC worker for
 * the same reason: `importScripts` gives the library the global a module worker
 * would not. The library is still fetched from `/vendor/`, never bundled.
 */
async function loadLibheif(): Promise<LibheifModule> {
  if (!libheifModule) {
    const attempt = libheifAttempts++;
    libheifModule = (async () => {
      await runClassicScript(vendorUrl("libheif.js", attempt));
      const factory = (globalThis as { libheif?: LibheifFactory }).libheif;
      if (typeof factory !== "function") throw new Error("Could not load the HEIC decoder");
      const response = await fetch(vendorUrl("libheif.wasm", attempt));
      if (!response.ok) throw new Error("Could not load the HEIC decoder");
      return await factory({ wasmBinary: await response.arrayBuffer() });
    })().catch((err) => {
      // Clearing the memo is only half of it — the retry also has to ask for a
      // URL the HTTP cache has not already condemned, which is what the
      // attempt counter in vendorUrl buys. Without both, one flaky request for
      // these 1.4 MB breaks every later HEIC in the tab, including the retry
      // the user reaches for by re-dropping the photo.
      libheifModule = null;
      throw err;
    });
  }
  return await libheifModule;
}

/**
 * Decode a HEIC/HEIF to pixels, plus a warning when the container held more
 * than one picture. Alpha comes with them: HEIC carries it in its own
 * auxiliary item.
 *
 * WHICH image survives: the one the file marks primary, not index 0. The
 * container's `pitm` box names the main picture and nothing requires it to be
 * first — the decoder we used until 2026-09-12 always took `[0]`, which is why
 * the shipped copy's promise of "the primary image" was not reliably true.
 *
 * Every handle is freed, including the ones we discard: they are wasm heap
 * allocations, and a batch of bursts would otherwise grow the heap until it
 * aborted. (Same lesson as the TIFF per-page retention fixed in Wave 1.)
 */
async function decodeHeic(file: Blob): Promise<DecodedRaster> {
  const libheif = await loadLibheif();
  const decoder = new libheif.HeifDecoder();
  let images: HeifImage[] = [];
  try {
    images = decoder.decode(new Uint8Array(await file.arrayBuffer()));
    if (images.length === 0) throw new Error("This file has no image inside it");

    const main = images.find((image) => image.is_primary()) ?? images[0];
    const into = new ImageData(main.get_width(), main.get_height());
    const pixels = await new Promise<ImageData | null>((resolve) => {
      main.display(into, resolve);
    });
    if (!pixels) throw new Error("Could not decode this HEIC image");

    const warning = heicImageWarning(images.length);
    return { pixels, warnings: warning ? [warning] : [] };
  } finally {
    for (const image of images) image.free();
    // ⚠ FREEING THE CONTEXT IS NOT OPTIONAL, AND THE LIBRARY WILL NOT DO IT.
    // `HeifDecoder.decode()` frees the previous context only when it is called
    // AGAIN ON THE SAME INSTANCE — and a fresh instance per file (which is what
    // safety requires here, see below) is dropped before that ever happens, so
    // `heif_context_read_from_memory`'s copy of the whole file stays in the
    // wasm heap for the life of the tab.
    //
    // Measured 2026-09-12, 400 decodes of an 82,878-byte photo: the heap grows
    // 16.3 MB -> 48.6 MB without this line and stays flat at 16.3 MB with it.
    // ~81 KB retained per photo, i.e. roughly the file. A batch of 3 MB iPhone
    // photos would walk a browser into the same out-of-memory abort this swap
    // was partly made to escape.
    //
    // WHY NOT SHARE ONE DECODER INSTANCE, which would also free the previous
    // context: the image handles are used AFTER an `await` (display() is
    // callback-shaped), so two conversions running at once — which a batch
    // does — would let the second decode free the first's context out from
    // under live handles. A fresh decoder plus an explicit free is the version
    // that is both leak-free and safe.
    libheif.heif_context_free(decoder.decoder);
    decoder.decoder = null;
  }
}

async function tiffPagePixels(doc: TiffDocument, index: number): Promise<ImageData> {
  const { rgba, width, height } = await doc.page(index);
  const pixels = new ImageData(width, height);
  pixels.data.set(rgba.subarray(0, width * height * 4));
  return pixels;
}

async function decodeTiff(file: Blob): Promise<DecodedRaster> {
  const doc = openTiff(await file.arrayBuffer());
  const pixels = await tiffPagePixels(doc, 0);
  const warning = tiffPageWarning(doc.pageCount);
  return { pixels, warnings: warning ? [warning] : [] };
}

/**
 * Every page of a TIFF, encoded for a PDF. One page is decoded at a time:
 * scan and fax TIFFs run to hundreds of pages, and holding all their pixels at
 * once would run a phone out of memory.
 */
export async function tiffPagesForPdf(file: Blob): Promise<PreparedPage[]> {
  const doc = openTiff(await file.arrayBuffer());
  const pages: PreparedPage[] = [];
  for (let i = 0; i < doc.pageCount; i++) pages.push(await encodePageForPdf(await tiffPagePixels(doc, i)));
  return pages;
}

/** Decode on this thread. */
export function decodeRasterHere(file: Blob, kind: RasterKind): Promise<DecodedRaster> {
  return kind === "heic" ? decodeHeic(file) : decodeTiff(file);
}
