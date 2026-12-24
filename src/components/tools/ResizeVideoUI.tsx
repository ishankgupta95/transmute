"use client";

import { useCallback, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice } from "@/components/tools/ToolAside";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolHint, ToolNumber, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW, STAGE_MEDIA } from "@/components/workspace/shared";
import { toolLimits } from "@/data/tool-limits";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { useVideoFile } from "@/hooks/useVideoFile";
import { cn } from "@/lib/utils/cn";
import { formatClock, formatFileSize } from "@/lib/utils/file-helpers";

interface Size {
  width: number;
  height: number;
}

/** Named by the short side, as players do: a phone's 1080p is 1080 wide. */
const SIZES = [2160, 1440, 1080, 720, 480, 360] as const;
const even = (n: number) => Math.max(32, Math.min(8192, Math.round(n / 2) * 2));

export function ResizeVideoUI() {
  const { file, probe, problem, url, open, close } = useVideoFile();
  /** null until something is picked, so the file's own size shows first. */
  const [picked, setPicked] = useState<Size | null>(null);
  const [locked, setLocked] = useState<"keep" | "free">("keep");

  const processFn = useCallback(async (f: File, size: Size, ctx: FileProcessorContext) => {
    const { resizeVideo } = await import("@/lib/tools/video-edit");
    return resizeVideo(f, size, ctx);
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);
  const resultUrl = useObjectUrl(result?.blob ?? null);

  const start = useCallback(
    (f: File | null) => {
      reset();
      setPicked(null);
      setLocked("keep");
      if (f) void open(f);
      else close();
    },
    [close, open, reset],
  );

  if (!file) {
    return (
      <DropZone
        accept={toolLimits["resize-video"].acceptFormats}
        practicalLimitNote={toolLimits["resize-video"].practicalLimitNote}
        onFiles={([f]) => f && start(f)}
        label="Drop a video to resize"
      />
    );
  }

  const busy = status === "processing";
  const short = probe ? Math.min(probe.width, probe.height) : 0;
  const forShort = (side: number): Size | null =>
    probe && {
      width: even((probe.width * side) / short),
      height: even((probe.height * side) / short),
    };
  const size = picked ?? (probe && { width: even(probe.width), height: even(probe.height) });
  const pick = (next: Size) => {
    if (result || error) reset();
    setPicked(next);
  };
  const unchanged = !!probe && !!size && size.width === probe.width && size.height === probe.height;
  const larger = !!probe && !!size && size.width * size.height > probe.width * probe.height * 1.02;

  return (
    <ToolScreen
      title={file.name}
      meta={probe ? `${probe.width} × ${probe.height} · ${formatClock(probe.durationSeconds)}` : undefined}
      trailing={size ? `${size.width} × ${size.height}` : undefined}
      stage={
        <CanvasStage className={cn(STAGE_GROW, "flex items-center justify-center bg-black")}>
          <video src={resultUrl ?? url ?? undefined} controls className={STAGE_MEDIA} />
        </CanvasStage>
      }
      stats={[
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
        { label: "FROM", value: probe ? `${probe.width} × ${probe.height}` : "—", tone: "neutral" },
        { label: "TO", value: size ? `${size.width} × ${size.height}` : "—" },
      ]}
      status={status}
      result={result}
      error={problem ?? error}
      progress={progress}
      action="Resize video"
      phase="RESIZING"
      blocked={!size || unchanged}
      notices={[
        unchanged && !result && "This is the size the video already has. Pick another to resize it.",
        larger &&
          "This is larger than the original. It fills a bigger frame, but it cannot add detail that was never recorded.",
      ]}
      onRun={() => size && process(file, size)}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolControl label="SIZE">
          <ToolChoice
            label="Size"
            value={SIZES.find((s) => forShort(s)?.height === size?.height) ?? 0}
            onChange={(side) => {
              const next = forShort(side);
              if (next) pick(next);
            }}
            disabled={busy || !probe}
            options={SIZES.map((s) => ({ value: s as number, label: `${s}p` }))}
          />
          <ToolHint>The number is the short side, so 720p works for upright phone videos too.</ToolHint>
        </ToolControl>
        {probe && size && (
          <ToolControl label="EXACT SIZE">
            <div className="grid grid-cols-2 gap-2.5">
              <ToolNumber
                label="Width"
                value={size.width}
                min={32}
                max={8192}
                step={2}
                disabled={busy}
                onChange={(width) =>
                  pick({
                    width: even(width),
                    height: locked === "keep" ? even((width * probe.height) / probe.width) : size.height,
                  })
                }
              />
              <ToolNumber
                label="Height"
                value={size.height}
                min={32}
                max={8192}
                step={2}
                disabled={busy}
                onChange={(height) =>
                  pick({
                    width: locked === "keep" ? even((height * probe.width) / probe.height) : size.width,
                    height: even(height),
                  })
                }
              />
            </div>
            <ToolChoice
              label="Proportions"
              fill
              value={locked}
              onChange={setLocked}
              disabled={busy}
              options={[
                { value: "keep", label: "Keep shape" },
                { value: "free", label: "Stretch" },
              ]}
            />
          </ToolControl>
        )}
      </ToolControlGroup>
    </ToolScreen>
  );
}
