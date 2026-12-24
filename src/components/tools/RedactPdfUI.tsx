"use client";

import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { DownloadButton } from "@/components/tools/DownloadButton";
import { DropZone } from "@/components/tools/DropZone";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { WarningMessage } from "@/components/tools/WarningMessage";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolChoice,
  ToolResetLink,
} from "@/components/tools/ToolAside";
import { CanvasFootnote, CanvasHeader, CanvasStage, StatStrip } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup, ToolProgress } from "@/components/tools/ToolControls";
import { CANVAS_COLUMN, chipClass } from "@/components/workspace/shared";
import { getToolBySlug } from "@/data/tools";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { usePdfPagePreview } from "@/hooks/usePdfPagePreview";
import type { RedactPdfOptions, RedactPdfResult } from "@/lib/tools/pdf-redact";
import {
  BOX_CORNERS,
  boxBetween,
  clampBox,
  DEFAULT_REDACT_DPI,
  dragCorner,
  growBox,
  isClick,
  moveBox,
  REDACT_DPIS,
  type BoxCorner,
  type PagePoint,
  type RedactBox,
  type RedactDpi,
} from "@/lib/tools/redact-boxes";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

/*
  REDACT PDF. The engine is `pdf-redact.ts`; read the note at the top of it.

  Two things this page must never do, because someone will share the file:

  - Offer a download that does not match the boxes on screen. Boxes and
    resolution are locked while a run is going, and the finished view shows the
    OUTPUT, not the editor. "Edit boxes" throws the output away first.
  - Let the covers here look like proof. They are see-through so you can aim
    them; the finished view is a render of the actual file.
*/

interface EditorBox extends RedactBox {
  id: number;
}

type Gesture =
  | { kind: "draw"; id: number; from: PagePoint }
  | { kind: "move"; from: PagePoint; original: EditorBox }
  | { kind: "resize"; corner: BoxCorner; original: EditorBox };

const PRACTICAL_LIMIT_NOTE = getToolBySlug("redact-pdf")?.practicalLimitNote;

const FIELD =
  "w-full rounded-md border border-border bg-bg-elevated px-2.5 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-45";
const NOTE = "font-body text-[11.5px] leading-[1.5] text-neutral-300";
const HINT = "font-body text-[10.5px] leading-[1.5] text-text-muted";
const PAGER = "rounded-[6px] px-2.5 py-[7px] text-[11.5px] disabled:cursor-not-allowed disabled:opacity-45";

const CORNER_CLASS: Record<BoxCorner, string> = {
  nw: "-left-2 -top-2 cursor-nwse-resize",
  ne: "-right-2 -top-2 cursor-nesw-resize",
  sw: "-bottom-2 -left-2 cursor-nesw-resize",
  se: "-bottom-2 -right-2 cursor-nwse-resize",
};

const ARROWS: Record<string, PagePoint> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const KEY_STEP = 0.005;

const DIMENSIONS = [
  ["x", "Left"],
  ["y", "Top"],
  ["width", "Width"],
  ["height", "Height"],
] as const;

const asPercent = (fraction: number) => Math.round(fraction * 10_000) / 100;

export function RedactPdfUI() {
  const [file, setFile] = useState<File | null>(null);
  const [page, setPage] = useState(1);
  const [boxes, setBoxes] = useState<EditorBox[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [dpi, setDpi] = useState<RedactDpi>(DEFAULT_REDACT_DPI);
  const nextId = useRef(1);
  const gesture = useRef<Gesture | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  const processFn = useCallback(
    async (f: File, options: RedactPdfOptions, ctx: FileProcessorContext) => {
      const { redactPdf } = await import("@/lib/tools/pdf-redact");
      return redactPdf(f, options, ctx);
    },
    [],
  );
  const processor = useFileProcessor<RedactPdfOptions>(processFn);
  const { status, error, progress, process, cancel, reset } = processor;
  // `redactPdf` is the only processor this hook is given, so its result is one.
  const result = processor.result as RedactPdfResult | null;
  const busy = status === "processing";

  // Once there is a result, every page shown is read back out of that file.
  const { view, error: viewError } = usePdfPagePreview(result?.blob ?? file, page);
  const [pageCount, setPageCount] = useState(0);
  if (view && view.pageCount !== pageCount) setPageCount(view.pageCount);

  const canEdit = !busy && !result && view !== null;
  const onThisPage = boxes.filter((b) => b.page === page);
  const selected = boxes.find((b) => b.id === selectedId) ?? null;

  const startWith = useCallback(
    (f: File | null) => {
      reset();
      setFile(f);
      setPage(1);
      setPageCount(0);
      setBoxes([]);
      setSelectedId(null);
      gesture.current = null;
    },
    [reset],
  );

  const editBox = (id: number, change: (box: EditorBox) => EditorBox) =>
    setBoxes((list) => list.map((b) => (b.id === id ? change(b) : b)));

  const addBox = (box: RedactBox): number => {
    const id = nextId.current++;
    setBoxes((list) => [...list, { ...box, id }]);
    setSelectedId(id);
    return id;
  };

  const removeBox = (id: number) => {
    setBoxes((list) => list.filter((b) => b.id !== id));
    setSelectedId(null);
    // Keep the keyboard on the page instead of dropping it to the document.
    stage.current?.focus();
  };

  const goTo = (target: number) => {
    setPage(Math.min(Math.max(1, Math.round(target) || 1), pageCount || 1));
    setSelectedId(null);
  };

  /* ── Pointer ───────────────────────────────────────────────────────────── */

  const pointOn = (e: PointerEvent<HTMLDivElement>): PagePoint => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canEdit || e.button !== 0 || gesture.current) return;
    const from = pointOn(e);
    const target = e.target as HTMLElement;
    const id = Number(target.closest<HTMLElement>("[data-box]")?.dataset.box);
    const original = boxes.find((b) => b.id === id);
    const corner = target.dataset.corner as BoxCorner | undefined;
    if (original) {
      setSelectedId(original.id);
      gesture.current = corner
        ? { kind: "resize", corner, original }
        : { kind: "move", from, original };
    } else {
      e.preventDefault();
      gesture.current = { kind: "draw", id: addBox(boxBetween(page, from, from)), from };
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const to = pointOn(e);
    if (g.kind === "draw") {
      editBox(g.id, (b) => ({ ...b, ...boxBetween(b.page, g.from, to) }));
    } else if (g.kind === "move") {
      editBox(g.original.id, () => moveBox(g.original, to.x - g.from.x, to.y - g.from.y));
    } else {
      editBox(g.original.id, () => dragCorner(g.original, g.corner, to));
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    // A plain click on the page is not a box.
    if (g?.kind === "draw" && isClick(g.from, pointOn(e))) removeBox(g.id);
  };

  /* ── Keyboard ──────────────────────────────────────────────────────────── */

  const handleBoxKey = (e: KeyboardEvent, box: EditorBox) => {
    if (!canEdit) return;
    const arrow = ARROWS[e.key];
    if (arrow) {
      e.preventDefault();
      const change = e.shiftKey ? growBox<EditorBox> : moveBox<EditorBox>;
      editBox(box.id, (b) => change(b, arrow.x * KEY_STEP, arrow.y * KEY_STEP));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeBox(box.id);
    }
  };

  if (!file) {
    return (
      <DropZone
        accept=".pdf"
        practicalLimitNote={PRACTICAL_LIMIT_NOTE}
        onFiles={(files) => files[0] && startWith(files[0])}
        label="Upload a PDF to redact"
      />
    );
  }

  const pagesWithBoxes = new Set(boxes.map((b) => b.page)).size;

  return (
    <>
      <div className={CANVAS_COLUMN}>
        <CanvasHeader
          file={result ? result.fileName : file.name}
          meta={`${pageCount || "—"} PAGE${pageCount === 1 ? "" : "S"} · ${formatFileSize(result?.newSize ?? file.size)}`}
          trailing={result ? "FINISHED FILE" : `${boxes.length} BOX${boxes.length === 1 ? "" : "ES"}`}
        />

        <CanvasStage className="flex min-h-[240px] items-center justify-center bg-bg-secondary p-4">
          {view ? (
            <div
              ref={stage}
              tabIndex={-1}
              data-redact-stage={result ? "result" : "edit"}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => (gesture.current = null)}
              className={cn(
                "relative inline-block select-none outline-none",
                canEdit && "cursor-crosshair touch-none",
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- data: URL of a canvas we rendered */}
              <img
                src={view.url}
                alt={
                  result
                    ? `Page ${page} of the finished file`
                    : `Page ${page}. Drag to cover part of it.`
                }
                draggable={false}
                className="block max-h-[min(68vh,860px)] max-w-full"
              />
              {!result &&
                onThisPage.map((box, i) => (
                  <div
                    key={box.id}
                    data-box={box.id}
                    className="absolute"
                    style={{
                      left: `${box.x * 100}%`,
                      top: `${box.y * 100}%`,
                      width: `${box.width * 100}%`,
                      height: `${box.height * 100}%`,
                    }}
                  >
                    <button
                      type="button"
                      aria-label={`Box ${i + 1} on page ${page}. Arrow keys move it, Shift and arrow keys resize it, Delete removes it.`}
                      disabled={busy}
                      onFocus={() => setSelectedId(box.id)}
                      onKeyDown={(e) => handleBoxKey(e, box)}
                      className={cn(
                        "absolute inset-0 size-full cursor-move bg-black/70 outline-2",
                        box.id === selectedId ? "outline-accent" : "outline-black",
                      )}
                    />
                    {box.id === selectedId &&
                      canEdit &&
                      BOX_CORNERS.map((corner) => (
                        <span
                          key={corner}
                          data-corner={corner}
                          aria-hidden="true"
                          className={cn(
                            "absolute size-4 rounded-full border-2 border-accent bg-white",
                            CORNER_CLASS[corner],
                          )}
                        />
                      ))}
                  </div>
                ))}
            </div>
          ) : (
            !viewError && (
              <span role="status" className={HINT}>
                {`Rendering page ${page}…`}
              </span>
            )
          )}
        </CanvasStage>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Pages">
          <button
            type="button"
            onClick={() => goTo(page - 1)}
            disabled={page <= 1}
            className={chipClass(false, PAGER)}
          >
            Previous page
          </button>
          <label className="flex items-center gap-2 font-body text-[12px] text-neutral-300">
            Page
            <input
              type="number"
              aria-label="Page"
              min={1}
              max={pageCount || 1}
              value={page}
              onChange={(e) => goTo(Number(e.target.value))}
              className={cn(FIELD, "w-18")}
            />
            {`of ${pageCount || "—"}`}
          </label>
          <button
            type="button"
            onClick={() => goTo(page + 1)}
            disabled={page >= pageCount}
            className={chipClass(false, PAGER)}
          >
            Next page
          </button>
        </div>

        <StatStrip
          stats={[
            { label: "PAGES", value: pageCount ? `${pageCount}` : "—", tone: "neutral" },
            { label: "BOXES", value: `${boxes.length}` },
            { label: "PAGES WITH BOXES", value: `${pagesWithBoxes}`, tone: "neutral" },
            { label: "OUTPUT", value: result ? formatFileSize(result.newSize) : "—", tone: "neutral" },
          ]}
        />
        <CanvasFootnote>
          {result
            ? "THIS IS THE FINISHED FILE — LOOK AT EVERY PAGE BEFORE YOU SHARE IT"
            : "DRAG ON THE PAGE TO ADD A BOX — SEE-THROUGH HERE, SOLID BLACK IN THE FILE"}
        </CanvasFootnote>

        {result && result.reducedPages.length > 0 && (
          <WarningMessage message={reducedMessage(result.reducedPages, dpi)} />
        )}
        {viewError && <ErrorMessage message={viewError} />}
        {status === "error" && <ErrorMessage message={error} />}
      </div>

      <ToolAside
        footer={
          <>
            <ul className="flex list-disc flex-col gap-1.5 pl-4">
              <li className={NOTE}>
                Every page becomes a picture. Text in the new file cannot be selected or searched,
                and the file may be larger.
              </li>
              <li className={NOTE}>
                Your original file is not changed and still contains everything. Share only the new
                one.
              </li>
              <li className={NOTE}>
                Only what you cover is removed. Check every page before you share it, and the file
                name too.
              </li>
            </ul>
            {busy && (
              <ToolProgress
                phase="REDACTING"
                percent={progress > 0 ? progress : null}
                label="Turning pages into pictures"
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
                primaryLabel="Redact PDF"
                onPrimary={() => void process(file, { boxes, dpi })}
                primaryDisabled={boxes.length === 0 || pageCount === 0}
              />
            )}
            {result && <ToolResetLink onClick={reset} label="EDIT BOXES" />}
            {!busy && <ToolResetLink onClick={() => startWith(null)} label="CHANGE FILE" />}
          </>
        }
      >
        <ToolControlGroup>
          <ToolControl label="BOXES">
            <div className="flex flex-wrap gap-[5px]" role="group" aria-label="All boxes">
              {boxes.length === 0 ? (
                <span className={HINT}>
                  None yet. Drag on the page, or click Add box and use the arrow keys.
                </span>
              ) : (
                boxes.map((box, i) => (
                  <button
                    key={box.id}
                    type="button"
                    disabled={!!result || busy}
                    aria-pressed={box.id === selectedId}
                    onClick={() => {
                      setPage(box.page);
                      setSelectedId(box.id);
                    }}
                    className={chipClass(box.id === selectedId, PAGER)}
                  >
                    {`${i + 1} · Page ${box.page}`}
                  </button>
                ))
              )}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => addBox({ page, x: 0.35, y: 0.45, width: 0.3, height: 0.05 })}
                className={chipClass(false, PAGER)}
              >
                Add box
              </button>
              <button
                type="button"
                disabled={!canEdit || !selected}
                onClick={() => selected && removeBox(selected.id)}
                className={chipClass(false, PAGER)}
              >
                Delete box
              </button>
            </div>
          </ToolControl>

          {selected && !result && (
            <ToolControl label="SELECTED BOX">
              <div className="grid grid-cols-2 gap-2">
                {DIMENSIONS.map(([key, label]) => (
                  <label key={key} className="flex min-w-0 flex-col gap-1">
                    <span className="font-body text-[11px] text-text-muted">{`${label} %`}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      disabled={!canEdit}
                      value={asPercent(selected[key])}
                      aria-label={`${label} of the selected box, percent of the page`}
                      onChange={(e) =>
                        editBox(selected.id, (b) =>
                          clampBox({ ...b, [key]: Number(e.target.value) / 100 }),
                        )
                      }
                      className={FIELD}
                    />
                  </label>
                ))}
              </div>
            </ToolControl>
          )}

          <ToolControl label="RESOLUTION">
            <ToolChoice
              label="Resolution"
              value={dpi}
              onChange={setDpi}
              disabled={busy || !!result}
              options={REDACT_DPIS.map((value) => ({ value, label: `${value} DPI` }))}
            />
            <span className={HINT}>
              Higher is sharper and makes a larger file. 200 suits most documents.
            </span>
          </ToolControl>
        </ToolControlGroup>

        <ToolAsideSection label="WHAT IS LEFT BEHIND">
          <span className={HINT}>
            The new file holds one picture per page and nothing else. The original’s text, links,
            form fields, comments, bookmarks, attachments and document details are not copied.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}

function reducedMessage(pages: { page: number; dpi: number }[], wanted: number): string {
  const list = pages.map((p) => `page ${p.page} (${p.dpi} DPI)`).join(", ");
  return `Too large for a browser canvas at ${wanted} DPI, so a lower resolution was used: ${list}. Check that the text there is still readable.`;
}
