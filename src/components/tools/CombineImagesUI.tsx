"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { ToolChoice, ToolSlider } from "@/components/tools/ToolAside";
import { CanvasStage, DocCard, DocStrip } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolButton, ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW } from "@/components/workspace/shared";
import { toolLimits } from "@/data/tool-limits";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useLatestRun } from "@/hooks/useLatestRun";
import {
  drawCollage,
  makeCollage,
  openPicture,
  planCollage,
  type CollageFormat,
  type CollageInput,
  type CollageOptions,
} from "@/lib/tools/image-collage";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

interface Picture extends CollageInput {
  id: number;
  /** A small copy, for the preview and the card. */
  small: HTMLCanvasElement;
  thumb: string;
}

const SMALL_SIDE = 700;
const PREVIEW_SIDE = 1200;
let nextId = 1;

async function readPicture(file: File): Promise<Picture> {
  const bitmap = await openPicture(file);
  const { width, height } = bitmap;
  const scale = Math.min(1, SMALL_SIDE / Math.max(width, height));
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(width * scale));
  small.height = Math.max(1, Math.round(height * scale));
  small.getContext("2d")?.drawImage(bitmap, 0, 0, small.width, small.height);
  bitmap.close();
  return { id: nextId++, file, width, height, small, thumb: small.toDataURL("image/webp", 0.7) };
}

export function CombineImagesUI() {
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  const [layout, setLayout] = useState<CollageOptions["layout"]>("row");
  const [columns, setColumns] = useState(2);
  const [gap, setGap] = useState(0);
  const [edge, setEdge] = useState<"yes" | "no">("no");
  const [colour, setColour] = useState("#ffffff");
  const [clear, setClear] = useState<"colour" | "clear">("colour");
  const [maxSide, setMaxSide] = useState(4096);
  const [format, setFormat] = useState<CollageFormat>("jpeg");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const adds = useLatestRun();

  const processFn = useCallback(
    async (
      _first: File,
      run: { inputs: CollageInput[]; options: Parameters<typeof makeCollage>[1] },
      ctx: FileProcessorContext,
    ) => makeCollage(run.inputs, run.options, ctx),
    [],
  );
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);

  const options = useMemo<CollageOptions>(
    () => ({
      layout,
      columns,
      gap,
      edge: edge === "yes",
      background: clear === "clear" && format !== "jpeg" ? null : colour,
      maxSide,
    }),
    [layout, columns, gap, edge, clear, format, colour, maxSide],
  );
  const { plan, planError } = useMemo(() => {
    try {
      return { plan: pictures.length ? planCollage(pictures, options) : null, planError: null };
    } catch (err) {
      return { plan: null, planError: err instanceof Error ? err.message : "These do not fit together." };
    }
  }, [pictures, options]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !plan) return;
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(plan.width, plan.height));
    canvas.width = Math.max(1, Math.round(plan.width * scale));
    canvas.height = Math.max(1, Math.round(plan.height * scale));
    // The plan is in full-size pixels; the small copies need theirs.
    const places = plan.places.map((p, i) => {
      const down = pictures[i].small.width / pictures[i].width;
      return { ...p, sx: p.sx * down, sy: p.sy * down, sw: p.sw * down, sh: p.sh * down };
    });
    drawCollage(ctx, pictures.map((p) => p.small), { ...plan, places }, options.background, scale);
  }, [plan, pictures, options.background]);

  const add = async (files: File[]) => {
    const wanted = adds.join();
    reset();
    setFailures([]);
    const problems: string[] = [];
    // One at a time: a phone's photos are 50 MB each once opened.
    for (const file of files) {
      try {
        const picture = await readPicture(file);
        if (!wanted()) return;
        setPictures((all) => [...all, picture]);
      } catch {
        problems.push(`${file.name} could not be opened as a picture, so it was left out.`);
      }
    }
    if (wanted()) setFailures(problems);
  };

  const change = <T,>(setter: (v: T) => void) => (v: T) => {
    if (result || error) reset();
    setter(v);
  };
  const move = (id: number, by: number) => {
    if (result || error) reset();
    setPictures((all) => {
      const from = all.findIndex((p) => p.id === id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= all.length) return all;
      const next = [...all];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  };
  const startOver = () => {
    adds.cancel();
    reset();
    setPictures([]);
    setPicked(null);
    setFailures([]);
  };

  const accept = toolLimits["combine-images"].acceptFormats;
  if (pictures.length === 0) {
    return (
      <>
        <DropZone
          accept={accept}
          multiple
          practicalLimitNote={toolLimits["combine-images"].practicalLimitNote}
          onFiles={(files) => void add(files)}
          label="Drop the pictures to combine"
        />
        {failures.map((f) => (
          <ErrorMessage key={f} message={f} />
        ))}
      </>
    );
  }

  const busy = status === "processing";
  const at = pictures.findIndex((p) => p.id === picked);

  return (
    <ToolScreen
      title="Combined picture"
      meta={`${pictures.length} ${pictures.length === 1 ? "PICTURE" : "PICTURES"}`}
      trailing={plan ? `${plan.width} × ${plan.height}` : undefined}
      stage={
        <>
          <CanvasStage className={cn(STAGE_GROW, "flex min-h-[260px] items-center justify-center p-4")}>
            <canvas ref={canvasRef} role="img" aria-label="The combined picture" className="max-h-full max-w-full" />
          </CanvasStage>
          <DocStrip>
            {pictures.map((p, i) => (
              <DocCard
                key={p.id}
                index={i + 1}
                name={p.file.name}
                meta={`${p.width} × ${p.height}`}
                thumb={p.thumb}
                onRemove={() => {
                  if (result || error) reset();
                  setPictures((all) => all.filter((x) => x.id !== p.id));
                }}
                draggableProps={{
                  role: "group",
                  tabIndex: 0,
                  "aria-label": `${p.file.name}, position ${i + 1} of ${pictures.length}. Use the left and right arrow keys to move it.`,
                  onFocus: () => setPicked(p.id),
                  onClick: (e: React.MouseEvent<HTMLElement>) => {
                    if (!(e.target as HTMLElement).closest("button")) e.currentTarget.focus();
                  },
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (busy || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                    e.preventDefault();
                    move(p.id, e.key === "ArrowRight" ? 1 : -1);
                  },
                }}
              />
            ))}
          </DocStrip>
          <DropZone accept={accept} multiple compact disabled={busy} onFiles={(files) => void add(files)} label="Add more pictures" />
        </>
      }
      stats={[
        { label: "PICTURES", value: String(pictures.length), tone: "neutral" },
        { label: "SIZE", value: plan ? `${plan.width} × ${plan.height}` : "—" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
      ]}
      status={status}
      result={result}
      error={planError ?? error}
      progress={progress}
      action="Combine images"
      phase="COMBINING"
      blocked={pictures.length < 2 || !plan}
      notices={[...failures, pictures.length === 1 && "Add at least one more picture."]}
      onRun={() =>
        process(pictures[0].file, { inputs: pictures, options: { ...options, format, quality: 0.92 } })
      }
      onCancel={cancel}
      onReset={startOver}
    >
      <ToolControlGroup>
        <ToolControl label="LAYOUT">
          <ToolChoice
            label="Layout"
            fill
            value={layout}
            onChange={change(setLayout)}
            disabled={busy}
            options={[
              { value: "row", label: "Side by side" },
              { value: "column", label: "Stacked" },
              { value: "grid", label: "Grid" },
            ]}
          />
          {layout === "grid" && (
            <ToolSlider
              label="Pictures in a row"
              display={String(columns)}
              hint="Grid boxes are all one size, so the edges of some pictures are cut."
              min={2}
              max={8}
              step={1}
              value={columns}
              onChange={change(setColumns)}
              disabled={busy}
            />
          )}
        </ToolControl>
        <ToolControl label="ORDER">
          <div className="flex gap-2">
            <ToolButton disabled={busy || at <= 0} onClick={() => picked !== null && move(picked, -1)}>
              Move left
            </ToolButton>
            <ToolButton
              disabled={busy || at < 0 || at === pictures.length - 1}
              onClick={() => picked !== null && move(picked, 1)}
            >
              Move right
            </ToolButton>
          </div>
          <ToolHint>{at < 0 ? "Choose a picture in the strip to move it." : `Moving ${pictures[at].file.name}.`}</ToolHint>
        </ToolControl>
        <ToolSlider
          label="Gap"
          display={`${gap} px`}
          min={0}
          max={200}
          step={2}
          value={gap}
          onChange={change(setGap)}
          disabled={busy}
        />
        {gap > 0 && (
          <ToolControl label="BACKGROUND">
            <ToolChoice
              label="Gap around the outside"
              fill
              value={edge}
              onChange={change(setEdge)}
              disabled={busy}
              options={[
                { value: "no", label: "Between only" },
                { value: "yes", label: "Around too" },
              ]}
            />
            {format !== "jpeg" && (
              <ToolChoice
                label="Background"
                fill
                value={clear}
                onChange={change(setClear)}
                disabled={busy}
                options={[
                  { value: "colour", label: "Color" },
                  { value: "clear", label: "See-through" },
                ]}
              />
            )}
            {options.background !== null && (
              <label className="flex items-center justify-between gap-3 font-body text-[13px] text-neutral-300">
                Background color
                <input
                  type="color"
                  value={colour}
                  disabled={busy}
                  onChange={(e) => change(setColour)(e.target.value)}
                  className="h-9 w-14 cursor-pointer rounded-md border border-border bg-bg-elevated p-1"
                />
              </label>
            )}
          </ToolControl>
        )}
        <ToolControl label="SAVE AS">
          <ToolChoice
            label="File format"
            fill
            value={format}
            onChange={change(setFormat)}
            disabled={busy}
            options={[
              { value: "jpeg", label: "JPG" },
              { value: "png", label: "PNG" },
              { value: "webp", label: "WebP" },
            ]}
          />
          <ToolChoice
            label="Longest side"
            fill
            value={maxSide}
            onChange={change(setMaxSide)}
            disabled={busy}
            options={[
              { value: 2048, label: "2048 px" },
              { value: 4096, label: "4096 px" },
              { value: 8192, label: "8192 px" },
            ]}
          />
          <ToolHint>The longest side is a limit. Pictures are never enlarged past the biggest one.</ToolHint>
        </ToolControl>
      </ToolControlGroup>
    </ToolScreen>
  );
}
