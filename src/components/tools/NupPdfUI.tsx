"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice } from "@/components/tools/ToolAside";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW } from "@/components/workspace/shared";
import { useFileProcessor } from "@/hooks/useFileProcessor";
import { usePdfFile } from "@/hooks/usePdfFile";
import { PAGES_PER_SHEET, placeOnSheet, planNup, type NupOptions } from "@/lib/tools/pdf-nup-plan";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { PDF_PAGE_SIZES } from "@/lib/workers/pdf-protocol";

const SHEETS = [
  { value: "a4", label: "A4" },
  { value: "letter", label: "Letter" },
  { value: "a3", label: "A3" },
  { value: "legal", label: "Legal" },
] as const;
const PREVIEW_WIDTH = 900;

export function NupPdfUI() {
  const { file, doc, problem, open, close } = usePdfFile();
  const [perSheet, setPerSheet] = useState<number>(2);
  const [sheet, setSheet] = useState<(typeof SHEETS)[number]["value"]>("a4");
  const [gap, setGap] = useState(14);
  const [order, setOrder] = useState<NupOptions["order"]>("across");
  const [border, setBorder] = useState<"line" | "none">("line");
  const [drawError, setDrawError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const processFn = useCallback(async (f: File, options: NupOptions) => {
    const { nupPdf } = await import("@/lib/tools/pdf-engine");
    const bytes = await nupPdf(await f.arrayBuffer(), options);
    const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
    const name = `${f.name.replace(/\.pdf$/i, "")}-${options.perSheet}-per-sheet.pdf`;
    return { blob, fileName: name, originalSize: f.size, newSize: blob.size };
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);

  // The first sheet, laid out by the same plan the saved file uses.
  useEffect(() => {
    if (!doc) return;
    let stopped = false;
    void (async () => {
      try {
        const { renderPageFromDoc } = await import("@/lib/tools/pdf-engine");
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });
        const options = { perSheet, sheet: PDF_PAGE_SIZES[sheet], gap, order, border: false };
        const grid = planNup(first, options);
        const zoom = PREVIEW_WIDTH / Math.max(grid.width, grid.height);
        const drawing = document.createElement("canvas");
        drawing.width = Math.round(grid.width * zoom);
        drawing.height = Math.round(grid.height * zoom);
        const ctx = drawing.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, drawing.width, drawing.height);
        for (let slot = 0; slot < Math.min(perSheet, doc.numPages); slot++) {
          const { width, height } = (await doc.getPage(slot + 1)).getViewport({ scale: 1 });
          const at = placeOnSheet(slot, { width, height }, grid, options);
          const page = await renderPageFromDoc(doc, slot + 1, at.scale * zoom);
          if (stopped) return;
          const box = [at.x, grid.height - at.y - at.height, at.width, at.height].map((v) => v * zoom);
          ctx.drawImage(page, box[0], box[1], box[2], box[3]);
          if (border === "line") {
            ctx.strokeStyle = "#999";
            ctx.strokeRect(box[0], box[1], box[2], box[3]);
          }
        }
        const canvas = canvasRef.current;
        if (stopped || !canvas) return;
        canvas.width = drawing.width;
        canvas.height = drawing.height;
        canvas.getContext("2d")?.drawImage(drawing, 0, 0);
        setDrawError(null);
      } catch (err) {
        if (!stopped) setDrawError(err instanceof Error ? err.message : "The preview could not be drawn.");
      }
    })();
    return () => {
      stopped = true;
    };
  }, [doc, perSheet, sheet, gap, order, border]);

  const start = useCallback(
    (f: File | null) => {
      reset();
      setDrawError(null);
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
      <DropZone accept=".pdf" onFiles={([f]) => f && start(f)} label="Drop a PDF to fit several pages on a sheet" />
    );
  }

  const busy = status === "processing";
  const pages = doc?.numPages ?? 0;

  return (
    <ToolScreen
      title={file.name}
      meta={doc ? `${pages} ${pages === 1 ? "PAGE" : "PAGES"} · ${formatFileSize(file.size)}` : formatFileSize(file.size)}
      trailing={`${perSheet} PER SHEET`}
      stage={
        <CanvasStage className={cn(STAGE_GROW, "flex min-h-[260px] items-center justify-center p-4")}>
          <canvas ref={canvasRef} role="img" aria-label="The first sheet" className="max-h-full max-w-full" />
        </CanvasStage>
      }
      stats={[
        { label: "PAGES", value: pages ? String(pages) : "—", tone: "neutral" },
        { label: "SHEETS", value: pages ? String(Math.ceil(pages / perSheet)) : "—" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
      ]}
      status={status}
      result={result}
      error={problem ?? error ?? drawError}
      progress={progress}
      action="Create sheets"
      phase="CREATING SHEETS"
      blocked={!doc}
      onRun={() => process(file, { perSheet, sheet: PDF_PAGE_SIZES[sheet], gap, order, border: border === "line" })}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolControl label="PAGES PER SHEET">
          <ToolChoice
            label="Pages per sheet"
            value={perSheet}
            onChange={change(setPerSheet)}
            disabled={busy}
            options={PAGES_PER_SHEET.map((n) => ({ value: n as number, label: String(n) }))}
          />
        </ToolControl>
        <ToolControl label="PAPER">
          <ToolChoice label="Paper size" fill value={sheet} onChange={change(setSheet)} disabled={busy} options={SHEETS} />
          <ToolHint>The sheet is turned whichever way shows the pages larger.</ToolHint>
        </ToolControl>
        <ToolControl label="ORDER">
          <ToolChoice
            label="Page order"
            fill
            value={order}
            onChange={change(setOrder)}
            disabled={busy}
            options={[
              { value: "across", label: "Across, then down" },
              { value: "down", label: "Down, then across" },
            ]}
          />
        </ToolControl>
        <ToolControl label="SPACE">
          <ToolChoice
            label="Space between pages"
            fill
            value={gap}
            onChange={change(setGap)}
            disabled={busy}
            options={[
              { value: 0, label: "None" },
              { value: 14, label: "5 mm" },
              { value: 28, label: "10 mm" },
            ]}
          />
          <ToolChoice
            label="Line around pages"
            fill
            value={border}
            onChange={change(setBorder)}
            disabled={busy}
            options={[
              { value: "line", label: "Thin line" },
              { value: "none", label: "No line" },
            ]}
          />
        </ToolControl>
        <ToolHint>Text stays sharp and can still be selected. Links and comments are left out, because they can&apos;t be shrunk with the page.</ToolHint>
      </ToolControlGroup>
    </ToolScreen>
  );
}
