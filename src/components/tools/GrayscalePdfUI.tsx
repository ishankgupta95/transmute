"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice, ToolSlider } from "@/components/tools/ToolAside";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW } from "@/components/workspace/shared";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { usePdfFile } from "@/hooks/usePdfFile";
import type { GreyPdfOptions } from "@/lib/tools/pdf-grey";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

export function GrayscalePdfUI() {
  const { file, doc, problem, open, close } = usePdfFile();
  const [method, setMethod] = useState<GreyPdfOptions["method"]>("keep");
  const [dpi, setDpi] = useState(200);
  const [page, setPage] = useState(1);
  const [drawError, setDrawError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const processFn = useCallback(async (f: File, options: GreyPdfOptions, ctx: FileProcessorContext) => {
    const { greyscalePdf } = await import("@/lib/tools/pdf-grey");
    return greyscalePdf(f, options, ctx);
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);

  useEffect(() => {
    if (!doc) return;
    let stopped = false;
    void (async () => {
      try {
        const [{ renderPageFromDoc }, { greyCanvas }] = await Promise.all([
          import("@/lib/tools/pdf-engine"),
          import("@/lib/tools/pdf-grey"),
        ]);
        const drawn = await renderPageFromDoc(doc, page, 1.5);
        greyCanvas(drawn);
        const canvas = canvasRef.current;
        if (stopped || !canvas) return;
        canvas.width = drawn.width;
        canvas.height = drawn.height;
        canvas.getContext("2d")?.drawImage(drawn, 0, 0);
        setDrawError(null);
      } catch (err) {
        if (!stopped) setDrawError(err instanceof Error ? err.message : "The preview could not be drawn.");
      }
    })();
    return () => {
      stopped = true;
    };
  }, [doc, page]);

  const start = useCallback(
    (f: File | null) => {
      reset();
      setPage(1);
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
    return <DropZone accept=".pdf" onFiles={([f]) => f && start(f)} label="Drop a PDF to make it grayscale" />;
  }

  const busy = status === "processing";
  const pages = doc?.numPages ?? 0;

  return (
    <ToolScreen
      title={file.name}
      meta={doc ? `${pages} ${pages === 1 ? "PAGE" : "PAGES"} · ${formatFileSize(file.size)}` : formatFileSize(file.size)}
      trailing="GRAYSCALE"
      stage={
        <CanvasStage className={cn(STAGE_GROW, "flex min-h-[260px] items-center justify-center p-4")}>
          <canvas ref={canvasRef} role="img" aria-label={`Page ${page} in shades of gray`} className="max-h-full max-w-full" />
        </CanvasStage>
      }
      stats={[
        { label: "PAGES", value: pages ? String(pages) : "—", tone: "neutral" },
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
      ]}
      status={status}
      result={result}
      error={problem ?? error ?? drawError}
      progress={progress}
      action="Make grayscale"
      phase="REMOVING COLOR"
      blocked={!doc}
      onRun={() => process(file, { method, dpi })}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolControl label="METHOD">
          <ToolChoice
            label="Method"
            fill
            value={method}
            onChange={change(setMethod)}
            disabled={busy}
            options={[
              { value: "keep", label: "Keep text" },
              { value: "pictures", label: "Pages as pictures" },
            ]}
          />
          <ToolHint>
            {method === "keep"
              ? "Text stays sharp and selectable, and the file hardly grows. The pages show in gray, but the original colors stay in the file underneath."
              : "Every page becomes a gray picture, so no color is left in the file. Text can no longer be selected or searched. Use this if a printer still prints in color."}
          </ToolHint>
        </ToolControl>
        {method === "pictures" && (
          <ToolControl label="SHARPNESS">
            <ToolChoice
              label="Dots per inch"
              fill
              value={dpi}
              onChange={change(setDpi)}
              disabled={busy}
              options={[150, 200, 300].map((d) => ({ value: d, label: `${d} DPI` }))}
            />
          </ToolControl>
        )}
        {pages > 1 && (
          <ToolSlider
            label="Page shown"
            display={`${page} of ${pages}`}
            min={1}
            max={pages}
            step={1}
            value={page}
            onChange={setPage}
          />
        )}
      </ToolControlGroup>
    </ToolScreen>
  );
}
