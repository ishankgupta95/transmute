"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Cropper from "cropperjs";
import "cropperjs/dist/cropper.css";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice, ToolSlider } from "@/components/tools/ToolAside";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolButton, ToolHint, ToolNumber, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW, STAGE_MEDIA } from "@/components/workspace/shared";
import { toolLimits } from "@/data/tool-limits";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useLatestRun } from "@/hooks/useLatestRun";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { useVideoFile } from "@/hooks/useVideoFile";
import { cn } from "@/lib/utils/cn";
import { formatClock, formatFileSize } from "@/lib/utils/file-helpers";
import type { CropRegion } from "@/lib/workers/video-protocol";

const SHAPES = [
  { value: "free", label: "Free", ratio: NaN },
  { value: "1:1", label: "1:1", ratio: 1 },
  { value: "9:16", label: "9:16", ratio: 9 / 16 },
  { value: "16:9", label: "16:9", ratio: 16 / 9 },
  { value: "4:5", label: "4:5", ratio: 4 / 5 },
] as const;

export function CropVideoUI() {
  const { file, probe, problem, open, close } = useVideoFile();
  const [shape, setShape] = useState<string>("free");
  const [box, setBox] = useState<CropRegion | null>(null);
  const [moment, setMoment] = useState(0);
  const [still, setStill] = useState<Blob | null>(null);
  const [stillError, setStillError] = useState<string | null>(null);
  const stillUrl = useObjectUrl(still);
  const latestStill = useLatestRun();
  const imageRef = useRef<HTMLImageElement>(null);
  const cropperRef = useRef<Cropper | null>(null);
  /** Where the frame was, for coming back to it after a crop. */
  const lastFrame = useRef<{ box: CropRegion; ratio: number } | null>(null);

  const processFn = useCallback(
    async (f: File, region: CropRegion, ctx: FileProcessorContext) => {
      const { cropVideo } = await import("@/lib/tools/video-edit");
      return cropVideo(f, { region }, ctx);
    },
    [],
  );
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);
  const resultUrl = useObjectUrl(result?.blob ?? null);

  // The picture the frame is drawn on. A short wait, so dragging the slider
  // asks for the moment it stops at and not for every one on the way.
  useEffect(() => {
    if (!file || !probe) return;
    const isCurrent = latestStill.start();
    const timer = setTimeout(async () => {
      try {
        const { captureVideoFrames } = await import("@/lib/workers/video-client");
        const [frame] = await captureVideoFrames(file, {
          times: [moment],
          width: probe.width,
          height: probe.height,
          mime: "image/jpeg",
          quality: 0.85,
        });
        if (isCurrent() && frame) setStill(frame.blob);
      } catch (err) {
        if (isCurrent()) setStillError(err instanceof Error ? err.message : "No picture could be read.");
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [file, probe, moment, latestStill]);

  useEffect(() => {
    const image = imageRef.current;
    if (!image || !stillUrl || result) return;
    const existing = cropperRef.current;
    if (existing) {
      // Same size of picture, so the frame stays where it was put.
      existing.replace(stillUrl, true);
      return;
    }
    cropperRef.current = new Cropper(image, {
      viewMode: 1,
      autoCropArea: 0.8,
      zoomable: false,
      movable: false,
      background: false,
      responsive: true,
      aspectRatio: lastFrame.current?.ratio ?? NaN,
      data: lastFrame.current?.box,
      crop: ({ detail }) =>
        setBox({
          x: Math.max(0, Math.round(detail.x)),
          y: Math.max(0, Math.round(detail.y)),
          width: Math.round(detail.width),
          height: Math.round(detail.height),
        }),
    });
  }, [stillUrl, result]);

  const dropCropper = useCallback(() => {
    cropperRef.current?.destroy();
    cropperRef.current = null;
  }, []);
  useEffect(() => dropCropper, [dropCropper]);
  // The finished video takes the frame's place on screen.
  useEffect(() => {
    if (result) dropCropper();
  }, [result, dropCropper]);

  const start = useCallback(
    (f: File | null) => {
      dropCropper();
      lastFrame.current = null;
      latestStill.cancel();
      reset();
      setStill(null);
      setStillError(null);
      setBox(null);
      setMoment(0);
      setShape("free");
      if (f) void open(f);
      else close();
    },
    [close, dropCropper, latestStill, open, reset],
  );

  if (!file) {
    return (
      <DropZone
        accept={toolLimits["crop-video"].acceptFormats}
        practicalLimitNote={toolLimits["crop-video"].practicalLimitNote}
        onFiles={([f]) => f && start(f)}
        label="Drop a video to crop"
      />
    );
  }

  const busy = status === "processing";
  const edit = (key: keyof CropRegion) => (value: number) => {
    cropperRef.current?.setData({ [key]: value });
  };

  return (
    <ToolScreen
      title={file.name}
      meta={probe ? `${probe.width} × ${probe.height} · ${formatClock(probe.durationSeconds)}` : undefined}
      trailing={box ? `${box.width} × ${box.height}` : undefined}
      stage={
        <CanvasStage className={cn(STAGE_GROW, "flex min-h-[240px] items-center justify-center bg-[#0c0e17]")}>
          {result && resultUrl ? (
            <video src={resultUrl} controls className={STAGE_MEDIA} />
          ) : (
            stillUrl && (
              /* eslint-disable-next-line @next/next/no-img-element -- blob: URL */
              <img ref={imageRef} src={stillUrl} alt="A picture from the video" className="block max-h-full max-w-full" />
            )
          )}
        </CanvasStage>
      }
      stats={[
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
        { label: "KEPT", value: box ? `${box.width} × ${box.height}` : "—" },
      ]}
      status={status}
      result={result}
      error={problem ?? stillError ?? error}
      progress={progress}
      action="Crop video"
      phase="CROPPING"
      blocked={!box}
      onRun={() => {
        if (!box) return;
        lastFrame.current = { box, ratio: SHAPES.find((s) => s.value === shape)?.ratio ?? NaN };
        process(file, box);
      }}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      {result ? (
        <ToolControlGroup>
          <ToolControl label="FRAME">
            <ToolButton onClick={reset}>Change the frame</ToolButton>
          </ToolControl>
        </ToolControlGroup>
      ) : (
        <ToolControlGroup>
          <ToolControl label="SHAPE">
            <ToolChoice
              label="Shape"
              fill
              value={shape}
              disabled={busy || !box}
              onChange={(value) => {
                setShape(value);
                cropperRef.current?.setAspectRatio(SHAPES.find((s) => s.value === value)?.ratio ?? NaN);
              }}
              options={SHAPES}
            />
          </ToolControl>
          {box && (
            <ToolControl label="FRAME">
              <div className="grid grid-cols-2 gap-2.5">
                <ToolNumber label="From left" value={box.x} min={0} onChange={edit("x")} disabled={busy} />
                <ToolNumber label="From top" value={box.y} min={0} onChange={edit("y")} disabled={busy} />
                <ToolNumber label="Width" value={box.width} min={32} onChange={edit("width")} disabled={busy} />
                <ToolNumber label="Height" value={box.height} min={32} onChange={edit("height")} disabled={busy} />
              </div>
              <ToolHint>In pixels of the video. Video sizes are even numbers, so an odd one moves by a pixel.</ToolHint>
            </ToolControl>
          )}
          {probe && (
            <ToolSlider
              label="Picture shown"
              display={formatClock(moment)}
              hint="Check the frame against another moment. The crop is the same all the way through."
              min={0}
              max={Math.max(0.1, Math.floor(probe.pictureEndSeconds * 10) / 10)}
              step={0.1}
              value={moment}
              onChange={setMoment}
              disabled={busy}
            />
          )}
        </ToolControlGroup>
      )}
    </ToolScreen>
  );
}
