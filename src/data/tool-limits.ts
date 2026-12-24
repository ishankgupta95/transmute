/**
 * The registry fields a tool's own screen needs before a file is chosen.
 *
 * They live apart from `tools.ts` because a screen that imports that module
 * takes all 209 entries with it — 33 KB gzipped, ahead of the drop zone, to
 * read one sentence. `tools.ts` reads the same values from here, so there is
 * still one copy. Import this from a tool screen, never `tools.ts`.
 */
export const toolLimits = {
  "compress-png": {
    practicalLimitNote:
      "Enforced: 12 megapixels and 48 MB of decoded image. oxipng holds the decoded raster in wasm memory, and a browser tab cannot give it back.",
  },
  "audio-trimmer": {
    practicalLimitNote:
      "Nothing is enforced, but the file is decoded to 32-bit float twice over — once on drop to draw the waveform, once to make the cut — at roughly 20 MB per minute of 44.1 kHz stereo each time.",
  },
  "merge-audio": {
    practicalLimitNote:
      "Nothing is enforced, but every file you add is decoded to 32-bit float at the same time — not one after another — then resampled, then copied again into one merged buffer, so the peak is several times the decoded size of the whole queue at roughly 20 MB per minute of 44.1 kHz stereo.",
  },
  "normalize-audio": {
    practicalLimitNote:
      "Nothing is enforced, but the waveform is decoded to 32-bit float in this tab at roughly 20 MB per minute of 44.1 kHz stereo, and the normalised file is built whole in the engine's memory before it is handed back.",
  },
  "change-audio-volume": {
    practicalLimitNote:
      "Nothing is enforced, but the file is decoded to 32-bit float in this tab — once to draw the waveform and once to scale it, at roughly 20 MB per minute of 44.1 kHz stereo — and the scaled copy is held alongside the original.",
  },
  "reverse-audio": {
    practicalLimitNote:
      "Nothing is enforced, but the file is decoded to 32-bit float in this tab — once for the waveform and once to reverse it, at roughly 20 MB per minute of 44.1 kHz stereo — with the reversed copy held beside the original.",
  },
  "remove-silence": {
    practicalLimitNote:
      "Nothing is enforced, but the waveform is decoded to 32-bit float in this tab at roughly 20 MB per minute of 44.1 kHz stereo, and the trimmed file is built whole in the engine's memory before it is handed back.",
  },
  "gif-to-mp4": {
    practicalLimitNote:
      "Nothing is enforced, but every frame is held decoded in memory at once, so a long GIF at full size can exhaust the tab before it finishes.",
  },
  "video-trimmer": {
    maxSizeMB: 1536,
  },
  "webm-to-mp4": {
    practicalLimitNote:
      "Nothing is enforced, and the recording is read from disk a piece at a time. The finished MP4 is held whole in this tab until you save it, so a very long recording can still run out of memory.",
  },
  "compress-video": {
    practicalLimitNote:
      "Nothing is enforced, and the clip is read from disk a piece at a time. The compressed MP4 is held whole in this tab until you save it, so a very long video can still run out of memory.",
  },
  "compress-video-to-size": {
    practicalLimitNote:
      "Nothing is enforced, and the clip is read from disk a piece at a time. The new MP4 is held whole in this tab until you save it, so aiming for a very large file can still run out of memory.",
  },
  "video-to-images": {
    acceptFormats: ".mp4,.webm,.mov,.m4v,.mkv",
    practicalLimitNote:
      "Nothing is enforced, but the clip is decoded by this tab and each frame is kept in memory as its own image until the ZIP is built, so a long run at full resolution is what exhausts the tab rather than a big input.",
  },
  "video-thumbnail": {
    acceptFormats: ".mp4,.webm,.mov,.m4v,.mkv",
    practicalLimitNote:
      "Nothing is enforced, but the frame is decoded and drawn at the clip's full size in this tab, so what binds is the memory a browser gives one page rather than anything measured about the file.",
  },
  "split-video": {
    acceptFormats: ".mp4,.webm,.mov,.avi,.mkv",
    maxSizeMB: 1536,
  },
  "merge-video": {
    acceptFormats: ".mp4,.mov,.mkv,.webm",
    maxSizeMB: 1536,
  },
  "har-viewer": {
    practicalLimitNote:
      "Nothing is enforced, but the whole file is read as one JavaScript string — Chrome refuses one past about 512 MB — and the parsed document and its request views then sit in tab memory beside it, measured at about 3.4 times the file's size on a 34 MB capture, with a second copy built while a redacted export is written.",
  },
  "extract-archive": {
    practicalLimitNote:
      "Nothing is enforced, but extraction copies the whole archive into the engine's memory in one block and allocates each file you pull out beside it, so a run holds the archive about twice over — measured at 88 MB of engine memory for a 48 MB tar whose largest member was 32 MB.",
  },
  "create-zip": {
    practicalLimitNote:
      "Nothing is enforced, but every file is held in memory at once while the finished archive is built whole beside them — zipping 256 MB of already-compressed files was measured at about 1.5 GB of peak memory.",
  },
  "unzip-files": {
    practicalLimitNote:
      "Nothing is enforced, and what binds is the UNPACKED total rather than the archive's own size — a small archive can hold an enormous amount, and extracting it was measured at about three times that unpacked total in memory.",
  },
  "svg-optimizer": {
    practicalLimitNote:
      "Nothing is enforced, but the whole file is parsed into one object per element and per attribute, held in this tab while thirty-odd passes rewrite it, and the run blocks the page until it finishes — so the ceiling here is this tab's own memory rather than a cap set for you.",
  },
  "redact-pdf": {
    practicalLimitNote:
      "Nothing is enforced, but every page is turned into a picture one at a time and the finished file is held in memory, so a very long document at 300 DPI can exhaust the tab.",
  },
  "crop-video": {
    acceptFormats: ".mp4,.webm,.mov,.m4v,.mkv",
    practicalLimitNote:
      "Nothing is enforced, and the clip is read from disk a piece at a time. The new MP4 is held whole in this tab until you save it, so a very long video can still run out of memory.",
  },
  "resize-video": {
    acceptFormats: ".mp4,.webm,.mov,.m4v,.mkv",
    practicalLimitNote:
      "Nothing is enforced, and the clip is read from disk a piece at a time. The new MP4 is held whole in this tab until you save it, so a very long video can still run out of memory.",
  },
  "video-speed-changer": {
    acceptFormats: ".mp4,.webm,.mov,.m4v,.mkv",
    practicalLimitNote:
      "Nothing is enforced, and the clip is read from disk a piece at a time. The new MP4 is held whole in this tab until you save it, so a very long video can still run out of memory.",
  },
  "add-subtitles-to-video": {
    acceptFormats: ".mp4,.webm,.mov,.m4v,.mkv",
    practicalLimitNote:
      "Nothing is enforced, and the clip is read from disk a piece at a time. The new MP4 is held whole in this tab until you save it, so a very long video can still run out of memory.",
  },
  "audio-speed-changer": {
    practicalLimitNote:
      "Nothing is enforced, but the whole recording is unpacked in this tab at roughly 20 MB per minute of stereo, so a recording of several hours can run out of memory.",
  },
  "fade-audio": {
    practicalLimitNote:
      "Nothing is enforced, but the whole recording is unpacked in this tab at roughly 20 MB per minute of stereo, so a recording of several hours can run out of memory.",
  },
  "combine-images": {
    acceptFormats: ".jpg,.jpeg,.png,.webp,.avif,.gif,.bmp,.heic,.heif,.tiff,.tif,.svg",
    practicalLimitNote:
      "Nothing is enforced, and the pictures are opened one at a time when you save. The finished picture is built whole in this tab's memory, and is at most 8192 pixels on its longest side.",
  },
  "mp3-tag-editor": {
    practicalLimitNote:
      "Nothing is enforced, and only the tags and the cover are read into this tab's memory. The sound is copied from disk when you save.",
  },
} as const;
