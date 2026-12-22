# Transmute

Convert, compress and edit files in your browser. 190 tools for images, PDFs, audio, video and developer data, with no uploads and no accounts.

**[transmute.tools](https://transmute.tools)**

![Transmute home page](assets/screenshot.png)

## Why

Most online converters send your file to a server first. Transmute has no server to send it to: the site is a static export, and every conversion runs on your own device.

## What it does

| Category | Tools | Examples |
| :-- | --: | :-- |
| [Image](https://transmute.tools/image-tools) | 56 | Convert, HEIC to JPG, crop, compress |
| [Developer](https://transmute.tools/developer-tools) | 56 | Format, diff, hash and convert data |
| [PDF](https://transmute.tools/pdf-tools) | 37 | Merge, split, rotate, reorder, compress |
| [Video](https://transmute.tools/video-tools) | 23 | Compress, convert, make GIFs |
| [Audio](https://transmute.tools/audio-tools) | 18 | Convert, merge, encode MP3 |

You can also save the engines to your device and [use them offline](https://transmute.tools/offline-access).

## How it works

- **Video and audio:** FFmpeg compiled to WebAssembly, WebCodecs for H.264 compression, and LAME for MP3
- **PDF:** pdf-lib for editing, PDF.js for rendering, qpdf for password protection
- **Images:** Canvas, libheif for HEIC, and OxiPNG for PNG compression
- **App:** Next.js static export, React, TypeScript and Tailwind CSS, hosted on GitHub Pages

Every engine is served from the site itself, never from a CDN. Transmute is tested in Chromium-based browsers.

## Development

```bash
npm install
npm run dev
```

| Command | What it does |
| :-- | :-- |
| `npm run build` | Static export to `out/` |
| `npm test` | Unit and integration tests |
| `npm run test:e2e` | Browser tests (needs the dev server running) |
| `npm run test:e2e:conversion` | Real conversions, checked for correct output |

## License

The source is public to read, but no open-source license is granted. Third-party engines keep their own licenses, listed at [transmute.tools/licenses](https://transmute.tools/licenses).
