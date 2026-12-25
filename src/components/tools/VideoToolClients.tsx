"use client";

import dynamic from "next/dynamic";
import { clientOnly } from "./client-only";
import type { Tool } from "@/data/tools";
import type { VideoContainer } from "@/lib/tools/video-remux";

const VideoToGifUI = dynamic(() => import("./VideoToGifUI").then((m) => ({ default: clientOnly(m.VideoToGifUI) })), { loading: () => null });
const GifToMp4UI = dynamic(() => import("./GifToMp4UI").then((m) => ({ default: clientOnly(m.GifToMp4UI) })), { loading: () => null });
const VideoTrimmerUI = dynamic(() => import("./VideoTrimmerUI").then((m) => ({ default: clientOnly(m.VideoTrimmerUI) })), { loading: () => null });
const Mp4ToMp3UI = dynamic(() => import("./Mp4ToMp3UI").then((m) => ({ default: clientOnly(m.Mp4ToMp3UI) })), { loading: () => null });
const WebmToMp4UI = dynamic(() => import("./WebmToMp4UI").then((m) => ({ default: clientOnly(m.WebmToMp4UI) })), { loading: () => null });
const CompressVideoUI = dynamic(() => import("./CompressVideoUI").then((m) => ({ default: clientOnly(m.CompressVideoUI) })), { loading: () => null });
const ScreenRecorderUI = dynamic(() => import("./ScreenRecorderUI").then((m) => ({ default: clientOnly(m.ScreenRecorderUI) })), { loading: () => null });
const VideoRemuxUI = dynamic(() => import("./VideoRemuxUI").then((m) => ({ default: clientOnly(m.VideoRemuxUI) })), { loading: () => null });
const MuteVideoUI = dynamic(() => import("./MuteVideoUI").then((m) => ({ default: clientOnly(m.MuteVideoUI) })), { loading: () => null });
const RotateVideoUI = dynamic(() => import("./RotateVideoUI").then((m) => ({ default: clientOnly(m.RotateVideoUI) })), { loading: () => null });
/*
  The frame, cut, join and camera pages. All five are single-slug tools with no
  registry-driven variant, so these wrappers pass nothing — the accept list and
  the size cap are read from the registry inside each component, by slug.
*/
const VideoToImagesUI = dynamic(() => import("./VideoToImagesUI").then((m) => ({ default: clientOnly(m.VideoToImagesUI) })), { loading: () => null });
const VideoThumbnailUI = dynamic(() => import("./VideoThumbnailUI").then((m) => ({ default: clientOnly(m.VideoThumbnailUI) })), { loading: () => null });
const SplitVideoUI = dynamic(() => import("./SplitVideoUI").then((m) => ({ default: clientOnly(m.SplitVideoUI) })), { loading: () => null });
const MergeVideoUI = dynamic(() => import("./MergeVideoUI").then((m) => ({ default: clientOnly(m.MergeVideoUI) })), { loading: () => null });
const WebcamRecorderUI = dynamic(() => import("./WebcamRecorderUI").then((m) => ({ default: clientOnly(m.WebcamRecorderUI) })), { loading: () => null });
const CropVideoUI = dynamic(() => import("./CropVideoUI").then((m) => ({ default: clientOnly(m.CropVideoUI) })), { loading: () => null });
const ResizeVideoUI = dynamic(() => import("./ResizeVideoUI").then((m) => ({ default: clientOnly(m.ResizeVideoUI) })), { loading: () => null });
const VideoSpeedUI = dynamic(() => import("./VideoSpeedUI").then((m) => ({ default: clientOnly(m.VideoSpeedUI) })), { loading: () => null });
const VideoSubtitlesUI = dynamic(() => import("./VideoSubtitlesUI").then((m) => ({ default: clientOnly(m.VideoSubtitlesUI) })), { loading: () => null });

const VIDEO_CONTAINERS = ["mp4", "mov", "mkv"] as const;

function isVideoContainer(value: string | undefined): value is VideoContainer {
  return VIDEO_CONTAINERS.includes(value as VideoContainer);
}

/**
 * Which container a `video-remux` page converts INTO.
 *
 * Six slugs — the `video-to-mp4` hub plus mov/mkv/avi→mp4 and mp4→mov/mkv —
 * share one component, so the target has to come off the registry entry rather
 * than a `switch` on the slug. `targetFormat` is the field `PdfToJpgClient`
 * reads for exactly this job (`PdfToolClients.tsx:30`); it is read through a
 * widening assignment because that field's union is written for the image
 * tools, and this file must compile whether or not it has grown a video arm.
 *
 * The fallback is the slug's own `-to-<ext>` tail, which every page in this
 * cluster carries — ONE rule for all six, not a per-slug table.
 */
function remuxTarget(tool: Tool): VideoContainer {
  const declared: string | undefined = tool.targetFormat;
  if (isVideoContainer(declared)) return declared;
  const tail = /-to-([a-z0-9]+)$/.exec(tool.slug)?.[1];
  if (isVideoContainer(tail)) return tail;
  return "mp4";
}

export function VideoToGifClient() {
  return <VideoToGifUI />;
}

export function GifToMp4Client() {
  return <GifToMp4UI />;
}

export function VideoTrimmerClient() {
  return <VideoTrimmerUI />;
}

export function Mp4ToMp3Client() {
  return <Mp4ToMp3UI />;
}

export function WebmToMp4Client() {
  return <WebmToMp4UI />;
}

export function CompressVideoClient({ tool }: { tool: Tool }) {
  return <CompressVideoUI acceptFormats={tool.acceptFormats} />;
}

/**
 * `compress-video-to-size` — the same WebCodecs encoder, asked a different
 * question: a ceiling in MB instead of one of the three named presets.
 *
 * `mode` is passed EXPLICITLY rather than left to be inferred from the seed
 * being present. A registry entry that forgot `defaultTargetSizeKb` would
 * otherwise render the preset page under this page's URL — a wrong tool with
 * no error anywhere. The seed itself is optional and only pre-fills the field.
 */
export function CompressVideoToSizeClient({ tool }: { tool: Tool }) {
  return (
    <CompressVideoUI
      mode="target-size"
      defaultTargetSizeKb={tool.defaultTargetSizeKb}
      acceptFormats={tool.acceptFormats}
    />
  );
}

export function ScreenRecorderClient() {
  return <ScreenRecorderUI />;
}

export function VideoRemuxClient({ tool }: { tool: Tool }) {
  return (
    <VideoRemuxUI
      target={remuxTarget(tool)}
      acceptFormats={tool.acceptFormats}
      sizeCapMB={tool.maxSizeMB}
    />
  );
}

export function MuteVideoClient({ tool }: { tool: Tool }) {
  return <MuteVideoUI acceptFormats={tool.acceptFormats} sizeCapMB={tool.maxSizeMB} />;
}

export function RotateVideoClient({ tool }: { tool: Tool }) {
  return <RotateVideoUI acceptFormats={tool.acceptFormats} sizeCapMB={tool.maxSizeMB} />;
}

export function VideoToImagesClient() {
  return <VideoToImagesUI />;
}

export function VideoThumbnailClient() {
  return <VideoThumbnailUI />;
}

export function SplitVideoClient() {
  return <SplitVideoUI />;
}

export function MergeVideoClient() {
  return <MergeVideoUI />;
}

export function WebcamRecorderClient() {
  return <WebcamRecorderUI />;
}

export function CropVideoClient() {
  return <CropVideoUI />;
}

export function ResizeVideoClient() {
  return <ResizeVideoUI />;
}

export function VideoSpeedClient() {
  return <VideoSpeedUI />;
}

export function VideoSubtitlesClient() {
  return <VideoSubtitlesUI />;
}
