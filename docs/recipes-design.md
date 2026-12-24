# Recipes: design note

Status: proposal, 2026-12-23. Nothing here is built.

**The idea.** Drop 50 HEIC photos, choose "resize to 2000 px, remove metadata, convert to WebP", get one ZIP. A recipe is a short, saved list of steps applied to every file.

**Recommendation.** Build it for images only, as one job per file in the existing image worker: decode once, apply the pixel steps, encode once. Do not chain the existing tool functions; each one encodes its output, so four steps would mean four lossy saves.

## What already exists

| Piece | What it gives us | What is missing |
|---|---|---|
| `/workspace` (`src/components/workspace/Workspace.tsx`) | A shell that mounts one tool at a time, chosen by `?tool=` | It has no notion of a file passing from tool to tool. Its "pipeline" strip is a label. |
| `useBatchProcessor` (`src/hooks/useBatchProcessor.ts`) | Per-file status, progress and errors; one failure does not stop the rest; cancel keeps finished files | Starts every file at once and keeps every result in memory |
| `WorkerPool` (`src/lib/workers/pool.ts`) | Up to 4 workers, 8 on devices reporting 8 GB; a memory budget; abort ends the running worker | The budget counts only what callers declare |
| Image jobs (`src/lib/workers/image-protocol.ts`, `image.worker.ts`) | `convert`, `compress`, `resize`, `edit`, each decode → draw → encode | A job holds exactly one operation |
| ZIP (`downloadFilesAsZip`, `src/lib/utils/download.ts`) | One download for many files | Holds all inputs and the finished ZIP together |

## What can be chained

The test is whether the logic is separate from the UI and works on pixels.

- **Ready:** rotate, flip, watermark, border and circle crop. Their geometry is already pure, in `src/lib/tools/image-edit-core.ts`, and draws onto any canvas.
- **Ready with a small split:** resize and convert. The pixel part must be separated from the encode in `image.worker.ts`.
- **Free:** remove metadata. Every canvas encode drops it. As a step on its own it means "re-encode", and the UI must say so. `/remove-metadata` is the choice when the pixels must not be re-encoded.
- **Must be last:** compress to a target size. It searches over encodes, so it is an output setting, not a step.
- **Not in v1:** PDF, audio and video (different engines, and FFmpeg runs one job at a time); anything needing a region per photo, such as pixelate, crop or redact.

## Shape

```ts
type Step =
  | { kind: "resize"; longestEdge: number }          // never enlarges
  | { kind: "rotate"; degrees: 90 | 180 | 270 }
  | { kind: "watermark"; text: string; position: WatermarkPosition; opacity: number };

interface RecipeOutput {
  format: "jpeg" | "png" | "webp";
  quality: number;                                    // 0–1, ignored for PNG
}

interface Recipe {
  version: 1;                                         // saved recipes outlive releases
  name: string;
  steps: Step[];                                      // pixel steps, in order
  output: RecipeOutput;                               // exactly one encode, always last
}

type FileOutcome =
  | { status: "done"; name: string; blob: Blob; warnings: string[] }
  | { status: "failed"; name: string; step: Step["kind"] | "decode" | "encode"; message: string }
  | { status: "cancelled"; name: string };
```

Keeping the encode out of `steps` makes "encode twice" impossible to write down. "Remove metadata" is not a step because it always happens; the UI states it.

**Quality.** Pixels stay as a bitmap or canvas between steps. Adjacent resizes collapse into one. If a recipe changes nothing about a file, copying the original would keep its metadata, so v1 always re-encodes and says so.

## Memory, failure, cancel, ZIP

- **Memory is the main risk.** A 12 MP photo is 48 MB decoded, and HEIC decodes on the main thread, before the pool can apply its budget. Fifty photos once peaked at 6.1 GB; `runImageJob` now allows two HEIC or TIFF jobs in flight, which brought that to 1.0 GB. Recipes must keep that rule: admit first, decode second.
- **Better estimates.** Admission uses file size × 12 + 16 MB. HEIC is much denser than JPEG, so for HEIC use the pixel size from the file header.
- **Partial failure.** Follow `useBatchProcessor`: mark the file, name the step that failed, finish the rest. The ZIP holds the successes. The screen says "47 of 50" before the download, not after.
- **Cancel.** Stop everything, keep finished files, offer them as a ZIP. The main-thread HEIC decode cannot be interrupted, so cancel waits for the current photo.
- **ZIP.** Store without compressing: WebP and JPEG do not shrink. `downloadFilesAsZip` already numbers repeated names, which recipes need: `IMG_1.heic` and `IMG_1.jpg` both become `IMG_1.webp`. JSZip builds the archive in memory, so cap a run by total output size and split into numbered ZIPs above it.

## Smallest v1

One page, `/image-recipe`. Three steps (resize, rotate, watermark) plus the output format. Up to 100 images. A preview of the first file. Status per file, cancel, ZIP. The last recipe is remembered on the device.

It needs one new worker operation, `recipe`, which reuses the pica resize and `drawEdit`. No new dependency.

Tests: a two-step run matches the same two steps done losslessly; the encoder is called once per file; 50 large HEICs stay under a measured memory ceiling; one broken file in ten leaves nine correct files; same-named inputs all survive.

**Leave out:** a node editor, branches and conditions, per-file settings, sharing recipes by link, folder watching, PDF/audio/video steps, starter recipes.

## Questions for the owner

1. Is this a new page or a mode of `/workspace`? A page is easier to find in search. `/workspace` is hidden from search engines.
2. Is 100 files the right cap, or should the limit be total megapixels?
3. Should a recipe be able to keep the capture date? Removing all metadata breaks photo sorting for some people.
