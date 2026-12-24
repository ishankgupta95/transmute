"use client";

import { useCallback, useState } from "react";
import { DownloadButton } from "@/components/tools/DownloadButton";
import { DropZone } from "@/components/tools/DropZone";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { WarningMessage } from "@/components/tools/WarningMessage";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolOutput,
  ToolResetLink,
} from "@/components/tools/ToolAside";
import { CanvasFootnote, CanvasHeader, CanvasStage, StatStrip } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup, ToolProgress } from "@/components/tools/ToolControls";
import { CANVAS_COLUMN, STAGE_GROW, STAGE_MEDIA } from "@/components/workspace/shared";
import { getToolBySlug } from "@/data/tools";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useIsClient } from "@/hooks/useIsClient";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import type { GifToMp4Options, GifToMp4Result } from "@/lib/tools/gif-to-mp4";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";
import {
  isWebCodecsEncodeSupported,
  WEBCODECS_UNSUPPORTED_MESSAGE,
} from "@/lib/utils/webcodecs-support";

const PRACTICAL_LIMIT_NOTE = getToolBySlug("gif-to-mp4")?.practicalLimitNote;
const LOOP_CHOICES = Array.from({ length: 10 }, (_, i) => i + 1);
const NOTE = "font-body text-[10.5px] leading-[1.5] text-text-muted";

export function GifToMp4UI() {
  // Read after mount, so the static export cannot bake in the build machine's
  // missing encoder.
  const mounted = useIsClient();
  const unsupported = mounted && !isWebCodecsEncodeSupported();
  const [file, setFile] = useState<File | null>(null);
  const [loops, setLoops] = useState(1);
  const [background, setBackground] = useState("#ffffff");

  const processFn = useCallback(
    async (f: File, options: GifToMp4Options, ctx: FileProcessorContext) => {
      const { gifToMp4 } = await import("@/lib/tools/gif-to-mp4");
      return gifToMp4(f, options, ctx);
    },
    [],
  );
  const processor = useFileProcessor<GifToMp4Options>(processFn);
  const { status, error, progress, process, cancel, reset } = processor;
  // `gifToMp4` is the only processor this hook is given, so its result is one.
  const result = processor.result as GifToMp4Result | null;

  const gifUrl = useObjectUrl(file);
  const videoUrl = useObjectUrl(result?.blob ?? null);
  const busy = status === "processing";

  const handleFiles = useCallback(
    (files: File[]) => {
      if (!files[0]) return;
      reset();
      setFile(files[0]);
    },
    [reset],
  );

  const handleReset = useCallback(() => {
    reset();
    setFile(null);
  }, [reset]);

  if (!file) {
    return (
      <>
        {unsupported && <ErrorMessage message={WEBCODECS_UNSUPPORTED_MESSAGE} />}
        <DropZone accept=".gif" practicalLimitNote={PRACTICAL_LIMIT_NOTE} onFiles={handleFiles} />
      </>
    );
  }

  const larger = result !== null && result.newSize > file.size;

  return (
    <>
      <div className={CANVAS_COLUMN}>
        <CanvasHeader file={file.name} meta={formatFileSize(file.size)} trailing="MP4" />

        <CanvasStage className={cn(STAGE_GROW, "flex items-center justify-center bg-black")}>
          {videoUrl ? (
            <video
              key={videoUrl}
              src={videoUrl}
              controls
              playsInline
              aria-label="The converted video"
              className={cn(STAGE_MEDIA, "bg-black")}
            />
          ) : (
            gifUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- a blob: GIF must animate; next/image would flatten it.
              <img src={gifUrl} alt="The GIF you chose, playing" className={STAGE_MEDIA} />
            )
          )}
        </CanvasStage>

        <StatStrip
          stats={[
            { label: "GIF", value: formatFileSize(file.size), tone: "neutral" },
            { label: "MP4", value: result ? formatFileSize(result.newSize) : "—" },
            {
              label: "CHANGE",
              value: result ? sizeChange(file.size, result.newSize) : "—",
              tone: larger ? "neutral" : "ok",
            },
            {
              label: "LENGTH",
              value: result ? `${(result.durationMs / 1000).toFixed(2)}s` : "—",
              tone: "neutral",
            },
          ]}
        />

        {result && (
          <CanvasFootnote>
            {`${result.width}×${result.height} · ${result.frameCount} FRAMES${loops > 1 ? ` × ${loops} LOOPS` : ""}`}
          </CanvasFootnote>
        )}
        {larger && (
          <WarningMessage
            message={`The MP4 is larger than your GIF: ${formatFileSize(result.newSize)} against ${formatFileSize(file.size)}. Very small or very simple GIFs are already compact${loops > 1 ? ", and every extra loop adds its frames again" : ""}. If size is what matters, keep the GIF.`}
          />
        )}
        {status === "error" && <ErrorMessage message={error} />}
        {unsupported && status !== "error" && (
          <ErrorMessage message={WEBCODECS_UNSUPPORTED_MESSAGE} />
        )}
      </div>

      <ToolAside
        footer={
          <>
            {busy && (
              <ToolProgress
                phase="CONVERTING"
                percent={progress > 0 ? progress : null}
                label="Converting the GIF to MP4"
              />
            )}
            {result ? (
              <DownloadButton
                blob={result.blob}
                fileName={result.fileName}
                className="w-full justify-center"
              />
            ) : busy ? (
              <ToolActions primaryLabel="Cancel" onPrimary={cancel} />
            ) : (
              <ToolActions
                primaryLabel="Convert to MP4"
                onPrimary={() => void process(file, { loops, background })}
                primaryDisabled={unsupported}
              />
            )}
            {!busy && <ToolResetLink onClick={handleReset} label="CHANGE FILE" />}
          </>
        }
      >
        <ToolControlGroup>
          <ToolControl label="LOOPS">
            <select
              aria-label="Loops"
              value={loops}
              disabled={busy}
              onChange={(e) => {
                setLoops(Number(e.target.value));
                // The finished video was made with the old setting.
                reset();
              }}
              className="w-full rounded-md border border-border bg-bg-elevated px-2.5 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {LOOP_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "Play once" : `Play ${n} times`}
                </option>
              ))}
            </select>
            <span className={NOTE}>
              An MP4 cannot store “loop forever” the way a GIF does. Turn on repeat in your player,
              or add loops here to make the video itself longer.
            </span>
          </ToolControl>
          <ToolControl label="BACKGROUND">
            <input
              type="color"
              aria-label="Background colour"
              value={background}
              disabled={busy}
              onChange={(e) => {
                setBackground(e.target.value);
                reset();
              }}
              className="h-9 w-12 flex-none cursor-pointer rounded-md border border-border bg-bg-elevated p-1"
            />
            <span className={NOTE}>
              This MP4 has no transparency, so any see-through part of the GIF is filled with this
              colour.
            </span>
          </ToolControl>
        </ToolControlGroup>

        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              ["Format", "MP4 · H.264"],
              ["Sound", "None"],
              ["Size", result ? `${result.width}×${result.height}` : "Same as the GIF"],
            ]}
          />
          <span className={NOTE}>
            Every frame keeps its own timing. H.264 needs even dimensions, so an odd width or height
            gains one extra pixel that repeats the edge. The picture is not stretched.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}

function sizeChange(before: number, after: number): string {
  const pct = Math.round(((after - before) / before) * 100);
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}
