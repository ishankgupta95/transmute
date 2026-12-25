"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice, ToolSlider } from "@/components/tools/ToolAside";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW, STAGE_MEDIA } from "@/components/workspace/shared";
import { toolLimits } from "@/data/tool-limits";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { useVideoFile } from "@/hooks/useVideoFile";
import type { VideoSpeedOptions } from "@/lib/tools/video-edit";
import { cn } from "@/lib/utils/cn";
import { formatClock, formatFileSize } from "@/lib/utils/file-helpers";

const SOUND = [
  { value: "pitch", label: "Same pitch" },
  { value: "tape", label: "Pitch follows" },
  { value: "none", label: "No sound" },
] as const;

const SOUND_NOTE: Record<VideoSpeedOptions["sound"], string> = {
  pitch: "Voices stay natural, only quicker or slower.",
  tape: "Faster sounds higher and slower sounds lower, like a tape.",
  none: "The new video has no soundtrack.",
};

export function VideoSpeedUI() {
  const { file, probe, problem, url, open, close } = useVideoFile();
  const [speed, setSpeed] = useState(2);
  const [sound, setSound] = useState<VideoSpeedOptions["sound"]>("pitch");
  const videoRef = useRef<HTMLVideoElement>(null);

  const processFn = useCallback(async (f: File, options: VideoSpeedOptions, ctx: FileProcessorContext) => {
    const { changeVideoSpeed } = await import("@/lib/tools/video-edit");
    return changeVideoSpeed(f, options, ctx);
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);
  const resultUrl = useObjectUrl(result?.blob ?? null);

  // The player can already do this, so the source plays the way it will come out.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = result ? 1 : speed;
    video.defaultPlaybackRate = video.playbackRate;
    video.preservesPitch = sound !== "tape";
    video.muted = !result && sound === "none";
  }, [speed, sound, result, resultUrl, url]);

  const start = useCallback(
    (f: File | null) => {
      reset();
      if (f) void open(f);
      else close();
    },
    [close, open, reset],
  );
  const change = <T,>(setter: (v: T) => void) => (v: T) => {
    if (result || error) reset();
    setter(v);
  };

  if (!file) {
    return (
      <DropZone
        accept={toolLimits["video-speed-changer"].acceptFormats}
        practicalLimitNote={toolLimits["video-speed-changer"].practicalLimitNote}
        onFiles={([f]) => f && start(f)}
        label="Drop a video to speed up or slow down"
      />
    );
  }

  const busy = status === "processing";
  const newLength = probe ? probe.durationSeconds / speed : 0;

  return (
    <ToolScreen
      title={file.name}
      meta={probe ? `${probe.width} × ${probe.height} · ${formatClock(probe.durationSeconds)}` : undefined}
      trailing={`${speed}×`}
      stage={
        <CanvasStage className={cn(STAGE_GROW, "flex items-center justify-center bg-black")}>
          <video ref={videoRef} src={resultUrl ?? url ?? undefined} controls className={STAGE_MEDIA} />
        </CanvasStage>
      }
      stats={[
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
        { label: "WAS", value: probe ? formatClock(probe.durationSeconds) : "—", tone: "neutral" },
        { label: "WILL BE", value: probe ? formatClock(newLength) : "—" },
      ]}
      status={status}
      result={result}
      error={problem ?? error}
      progress={progress}
      action="Change speed"
      phase="CHANGING SPEED"
      blocked={!probe || speed === 1}
      notices={[speed === 1 && "1× is the speed it already has. Pick another to change it."]}
      onRun={() => process(file, { speed, sound })}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolControl label="SPEED">
          <ToolChoice
            label="Speed"
            fill
            value={speed}
            onChange={change(setSpeed)}
            disabled={busy}
            options={[0.5, 1.25, 1.5, 2, 4].map((s) => ({ value: s, label: `${s}×` }))}
          />
          <ToolSlider
            label="Exact speed"
            display={`${speed}×`}
            hint="Play the video to hear it at this speed before you save it."
            min={0.25}
            max={4}
            step={0.05}
            value={speed}
            onChange={change((v: number) => setSpeed(Math.round(v * 100) / 100))}
            disabled={busy}
          />
        </ToolControl>
        {probe?.audio === "decodable" && (
          <ToolControl label="SOUND">
            <ToolChoice
              label="Sound"
              fill
              value={sound}
              onChange={change(setSound)}
              disabled={busy}
              options={SOUND}
            />
            <ToolHint>{SOUND_NOTE[sound]}</ToolHint>
          </ToolControl>
        )}
      </ToolControlGroup>
    </ToolScreen>
  );
}
