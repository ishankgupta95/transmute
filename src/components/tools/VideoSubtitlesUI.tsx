"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice, ToolSlider } from "@/components/tools/ToolAside";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolHint, ToolNumber, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW, STAGE_MEDIA } from "@/components/workspace/shared";
import { toolLimits } from "@/data/tool-limits";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useLatestRun } from "@/hooks/useLatestRun";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { useVideoFile } from "@/hooks/useVideoFile";
import {
  captionsAt,
  DEFAULT_CAPTION_STYLE,
  drawCaption,
  type CaptionCue,
  type CaptionStyle,
} from "@/lib/tools/caption-draw";
import type { BurnCaptionsOptions } from "@/lib/tools/video-edit";
import { cn } from "@/lib/utils/cn";
import { formatClock, formatFileSize } from "@/lib/utils/file-helpers";

const SUBTITLE_FILES = ".srt,.vtt,.ass,.ssa";
const COLOURS = [
  { value: "#ffffff", label: "White" },
  { value: "#ffe45c", label: "Yellow" },
] as const;

export function VideoSubtitlesUI() {
  const { file, probe, problem, url, open, close } = useVideoFile();
  const [captions, setCaptions] = useState<{ name: string; cues: CaptionCue[]; skipped: number } | null>(null);
  const [captionError, setCaptionError] = useState<string | null>(null);
  const [style, setStyle] = useState<CaptionStyle>(DEFAULT_CAPTION_STYLE);
  const [shift, setShift] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const latestCaptions = useLatestRun();

  const processFn = useCallback(async (f: File, options: BurnCaptionsOptions, ctx: FileProcessorContext) => {
    const { burnCaptions } = await import("@/lib/tools/video-edit");
    return burnCaptions(f, options, ctx);
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);
  const resultUrl = useObjectUrl(result?.blob ?? null);

  const cues = useMemo(
    () =>
      (captions?.cues ?? [])
        .map((c) => ({ ...c, start: c.start + shift, end: c.end + shift }))
        .filter((c) => c.end > 0),
    [captions, shift],
  );

  // The same drawing the video worker does, over the player.
  useEffect(() => {
    const video = videoRef.current;
    const canvas = overlayRef.current;
    if (!video || !canvas || !probe || result) return;
    canvas.width = probe.width;
    canvas.height = probe.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let shown: string | null = null;
    let frame = 0;
    const draw = () => {
      const text = captionsAt(cues, video.currentTime);
      if (text !== shown) {
        shown = text;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawCaption(ctx, canvas.width, canvas.height, text, style);
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [cues, probe, result, style]);

  const start = useCallback(
    (f: File | null) => {
      reset();
      latestCaptions.cancel();
      setCaptions(null);
      setCaptionError(null);
      setShift(0);
      if (f) void open(f);
      else close();
    },
    [close, latestCaptions, open, reset],
  );

  const openCaptions = useCallback(
    async (chosen: File) => {
      const isCurrent = latestCaptions.start();
      reset();
      setCaptionError(null);
      try {
        const { readCaptions } = await import("@/lib/tools/video-edit");
        const loaded = await readCaptions(chosen);
        if (!isCurrent()) return;
        setCaptions({ name: chosen.name, ...loaded });
        // Straight to the first line, so there is something to look at.
        const video = videoRef.current;
        if (video) video.currentTime = Math.max(0, loaded.cues[0].start + 0.05);
      } catch (err) {
        if (!isCurrent()) return;
        setCaptions(null);
        setCaptionError(err instanceof Error ? err.message : "This subtitle file could not be read.");
      }
    },
    [latestCaptions, reset],
  );

  const restyle = (patch: Partial<CaptionStyle>) => {
    if (result || error) reset();
    setStyle((s) => ({ ...s, ...patch }));
  };

  if (!file) {
    return (
      <DropZone
        accept={toolLimits["add-subtitles-to-video"].acceptFormats}
        practicalLimitNote={toolLimits["add-subtitles-to-video"].practicalLimitNote}
        onFiles={([f]) => f && start(f)}
        label="Drop a video to add subtitles to"
      />
    );
  }

  const busy = status === "processing";
  const inside = probe ? cues.filter((c) => c.start < probe.durationSeconds).length : cues.length;

  return (
    <ToolScreen
      title={file.name}
      meta={probe ? `${probe.width} × ${probe.height} · ${formatClock(probe.durationSeconds)}` : undefined}
      trailing={captions ? `${captions.cues.length} LINES` : undefined}
      stage={
        <>
          <CanvasStage className={cn(STAGE_GROW, "flex items-center justify-center bg-black")}>
            <video ref={videoRef} src={resultUrl ?? url ?? undefined} controls className={STAGE_MEDIA} />
            {!result && (
              <canvas
                ref={overlayRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full object-contain"
              />
            )}
          </CanvasStage>
          {!captions && (
            <DropZone
              compact
              accept={SUBTITLE_FILES}
              onFiles={([f]) => f && void openCaptions(f)}
              label="Add the subtitle file"
            />
          )}
        </>
      }
      stats={[
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
        { label: "SUBTITLES", value: captions?.name ?? "—" },
      ]}
      status={status}
      result={result}
      error={problem ?? captionError ?? error}
      progress={progress}
      action="Add subtitles"
      phase="DRAWING SUBTITLES"
      blocked={!probe || inside === 0}
      notices={[
        !!captions && !!probe && inside === 0 && "Every subtitle starts after the video ends. Check the shift, or that this is the right file.",
        !!captions && captions.skipped > 0 && `${captions.skipped} subtitles had no words or no length, so they were left out.`,
      ]}
      onRun={() => process(file, { cues, style })}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolControl label="PLACE">
          <ToolChoice
            label="Place"
            fill
            value={style.position}
            onChange={(position) => restyle({ position })}
            disabled={busy}
            options={[
              { value: "bottom", label: "Bottom" },
              { value: "top", label: "Top" },
            ]}
          />
        </ToolControl>
        <ToolSlider
          label="Letter size"
          display={`${(style.size * 100).toFixed(1)}%`}
          hint="Of the video's height."
          min={3}
          max={12}
          step={0.5}
          value={style.size * 100}
          onChange={(v) => restyle({ size: v / 100 })}
          disabled={busy}
        />
        <ToolControl label="LOOK">
          <ToolChoice
            label="Behind the words"
            fill
            value={style.backing}
            onChange={(backing) => restyle({ backing })}
            disabled={busy}
            options={[
              { value: "outline", label: "Outline" },
              { value: "box", label: "Dark box" },
            ]}
          />
          <ToolChoice
            label="Letter colour"
            fill
            value={style.colour}
            onChange={(colour) => restyle({ colour })}
            disabled={busy}
            options={COLOURS as readonly { value: string; label: string }[]}
          />
        </ToolControl>
        {captions && (
          <ToolControl label="TIMING">
            <ToolNumber
              label="Shift by seconds"
              value={shift}
              step={0.1}
              onChange={(v) => {
                if (result || error) reset();
                setShift(v);
              }}
              disabled={busy}
            />
            <ToolHint>Use a minus number to show every subtitle earlier.</ToolHint>
          </ToolControl>
        )}
      </ToolControlGroup>
    </ToolScreen>
  );
}
