# Adding a tool

Moved from the old session handoff on 2026-12-24.

## The files, in order

1. `src/data/tools.ts`: a `ToolType` and the entry (and `CONVERTER_TOOL_TYPES` for a converter).
   The description is 120–160 characters.
2. `src/data/tool-copy.ts`: `aboutText` of 200–400 words, `relatedTools` that exist, exclude the tool
   itself and do not repeat.
3. `src/lib/seo/tool-metadata.ts`: `HOW_TO_STEPS_BY_TOOL_TYPE`. A test checks the steps against controls the
   page really has.
4. The category barrel (`ImageToolClients.tsx` and friends), then `ToolClient.tsx`.
5. `EXPECTED_CLIENT` (and `UI_FOR_CLIENT`) in `ToolClient.test.tsx`.
6. `src/data/faqs.ts`: at least three.
7. `src/data/workspace.ts`. It spells engine names in capitals, and no test checks that field.
8. `ConversionMatrix.tsx` `ROUTES`, for a format-to-format tool.
9. `src/lib/pwa/offline.ts` counts and `offline.test.ts`.
10. Restart the dev server, then `node scripts/measure-tool-surfaces.mjs`.
11. For any new npm package: `node scripts/generate-license-notices.mjs`, and commit the result. A package
    that ships no LICENSE file is also named by hand on `/licenses`.

## Swapping or adding a served engine

Also: `copy:wasm` in `package.json`, the homepage `ENGINES` table and the text under it, `/privacy`,
`categories.ts` (`engine`, `download`), `CategoryHubPage`, `sw-policy.ts` `ENGINE_DIRS`, the `offline.ts`
bundle, `/licenses`, and the tests that pin them: `engine-disclosure`, `offline`, `category-hub-claims`,
`offline-copy-claims`, `sw-policy`, `vendor-loader-retry`. An engine's size is written in about 20 places and
only the homepage row is checked, so search for every spelling of the old number.

## Traps

- **Port 3000.** A leftover `next dev` or Playwright run is adopted silently, and its failures look like real
  bugs. So does a long-lived dev server, which keeps old modules after a registry edit. The PWA suite uses 4319.
- **HEIC rotation is an `irot` property, not an EXIF tag.** libheif applies it.
- **Do not assert exact RGB on saturated colours** through HEIC or JPEG: pure blue comes back `rgb(4,51,255)`.
  Check the dominant channel.
- **`HeifDecoder.decode()` frees its context only when called again on the same instance.** `decodeHeic` makes a
  new one per file, so it frees by hand; without that, 400 photos grew the heap from 16 to 49 MB.
- **A script that sets a global cannot be loaded with `import()`** unless it says so explicitly. libheif-js needs a
  classic script.
- **An Emscripten file that reads `document.currentScript.src` looks for its `.wasm` beside the page.** Pass
  `wasmBinary` instead.
- **A mocked `document.createElement` must call the real one bound beforehand**, or it calls itself forever.
- **A test that fails only in the full run** is usually near its time limit. Look at the timeout first.
- **`await decoder.tracks.ready`** before reading an `ImageDecoder`, which is absent on an insecure origin.
- **Calendar files:** joining a folded line removes the leading space.
- **Every new check must be able to fail.** Break the code, watch it fail, put it back.
