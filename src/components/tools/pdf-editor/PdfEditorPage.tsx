"use client";

import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { WarningMessage } from "@/components/tools/WarningMessage";
import { CanvasFootnote, CanvasHeader, CanvasStage, StatStrip } from "@/components/tools/ToolCanvas";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { cn } from "@/lib/utils/cn";
import {
  EDIT_DEFAULTS,
  EDIT_LABEL,
  REENCODE_JPEG_QUALITY,
  TEXT_LINE_HEIGHT_PT,
} from "./model";
import type { PdfEditor } from "./usePdfEditor";

/** The page, with the marks drawn where they will land. */
export function PdfEditorPage({ editor, file }: { editor: PdfEditor; file: File }) {
  const {
    selected,
    currentPage,
    pageIsDeleted,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleGestureCancel,
    pageEdits,
    strandedEdits,
    emptyText,
    imagelessMark,
    wouldEmptyDocument,
    characterMessage,
    pageLabel,
    pagesOut,
    pageCount,
    preview,
    edits,
    selectedId,
    drawArmed,
    draft,
    imageError,
    error,
  } = editor;

  return (
    <div className={CANVAS_COLUMN}>
      <CanvasHeader
        file={file.name}
        meta={`${pageCount || "—"} PAGE${pageCount === 1 ? "" : "S"} · ${formatFileSize(file.size)}`}
        trailing={`${edits.length} MARK${edits.length === 1 ? "" : "S"}`}
      />

      {/*
        No `STAGE_GROW`, and that is load-bearing rather than a style choice:
        the wrapper below has to shrink-wrap the <img> EXACTLY, because every
        gesture reads its bounding box as the page and the SVG overlay is
        `inset-0` of it. A stage that stretched and then clipped a tall page
        would leave the box and the picture describing different rectangles,
        and every mark would land somewhere other than where it was drawn.
      */}
      <CanvasStage className="flex items-center justify-center bg-bg-secondary p-4">
        {preview && (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handleGestureCancel}
            onLostPointerCapture={handleGestureCancel}
            className={cn(
              "relative inline-block touch-none select-none",
              pageIsDeleted
                ? "cursor-not-allowed opacity-40"
                : drawArmed || selected
                  ? "cursor-crosshair"
                  : "cursor-default",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- data: URL of a canvas we rendered; nothing for next/image to optimise under output: "export" */}
            <img
              src={preview.url}
              alt={`Page ${preview.page} — place marks on it`}
              draggable={false}
              className="block max-h-[min(62vh,720px)] max-w-full"
            />

            {/*
              The overlay is an SVG whose viewBox is the page in POINTS, so
              every mark is drawn in the engine's own units: a stroke's
              thickness is points, a text mark's size is points at the page's
              real scale rather than a guess in CSS pixels, and the fixed
              24 pt line advance can be drawn literally instead of described.
            */}
            <svg
              viewBox={`0 0 ${preview.width} ${preview.height}`}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full"
            >
              {pageEdits.map((edit) => {
                const x = (edit.x / 100) * preview.width;
                const y = (edit.y / 100) * preview.height;
                const isSelected = edit.id === selectedId;

                if (edit.kind === "text") {
                  // pdf-lib splits on newlines and never wraps, so the
                  // preview does exactly that: one tspan per line, the first
                  // on the baseline at (x, y) — which is where `drawText`
                  // starts — and each later one 24 pt below.
                  const lines = edit.text.split(/\r\n|[\n\r]/);
                  return (
                    <g key={edit.id}>
                      {isSelected && (
                        /*
                          An anchor caret, deliberately NOT a bounding box:
                          this component cannot measure Helvetica's advance
                          widths, so any box it drew round the words would be
                          a guess, and a guessed box next to real text reads
                          as a claim about the mark's extent. The caret claims
                          only what is exact — where the first line starts.
                        */
                        <path
                          d={`M ${x} ${y - edit.fontSize} L ${x} ${y} L ${x + edit.fontSize * 0.8} ${y}`}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth={1}
                          strokeDasharray="4 3"
                        />
                      )}
                      <text
                        x={x}
                        y={y}
                        fontFamily="Helvetica, Arial, sans-serif"
                        fontSize={edit.fontSize}
                        fontWeight={edit.bold ? "bold" : "normal"}
                        fill={edit.colour}
                        fillOpacity={edit.opacity / 100}
                      >
                        {lines.map((line, i) => (
                          <tspan key={i} x={x} dy={i === 0 ? 0 : TEXT_LINE_HEIGHT_PT}>
                            {/* A blank line still advances the baseline in
                                the PDF (T* runs regardless), so it has to
                                advance here too — an empty tspan would be
                                skipped by some renderers. */}
                            {line === "" ? " " : line}
                          </tspan>
                        ))}
                      </text>
                    </g>
                  );
                }

                if (edit.kind === "image") {
                  const w = (edit.width / 100) * preview.width;
                  // Exactly what `drawStamp` computes: the height follows the
                  // picture's own pixel aspect, never the page's.
                  const h = edit.image ? (edit.image.height / edit.image.width) * w : w * 0.6;
                  return (
                    <g key={edit.id}>
                      {edit.image ? (
                        <image
                          href={edit.image.url}
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          opacity={edit.opacity / 100}
                        />
                      ) : (
                        <rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill="#000000"
                          fillOpacity={0.25}
                          stroke="#ffffff"
                          strokeWidth={1}
                          strokeDasharray="6 4"
                        />
                      )}
                      {isSelected && (
                        <rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth={1}
                          strokeDasharray="4 3"
                        />
                      )}
                    </g>
                  );
                }

                if (edit.kind === "whiteout") {
                  const w = (edit.width / 100) * preview.width;
                  const h = (edit.height / 100) * preview.height;
                  return (
                    <g key={edit.id}>
                      <rect x={x} y={y} width={w} height={h} fill="#ffffff" />
                      {/* A white box on a white page is invisible, so the
                          preview outlines every cover. The outline is a
                          guide — the canvas footnote says so, because it is
                          NOT drawn into the download. */}
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        fill="none"
                        stroke={isSelected ? "#ffffff" : "#9aa0a6"}
                        strokeWidth={1}
                        strokeDasharray="4 3"
                      />
                    </g>
                  );
                }

                return (
                  <polyline
                    key={edit.id}
                    points={edit.points
                      .map((p) => `${p.x * preview.width},${p.y * preview.height}`)
                      .join(" ")}
                    fill="none"
                    stroke={edit.colour}
                    strokeOpacity={edit.opacity / 100}
                    strokeWidth={edit.strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={isSelected ? "6 4" : undefined}
                  />
                );
              })}

              {draft && draft.length > 1 && (
                <polyline
                  points={draft
                    .map(
                      (p) =>
                        `${(p.x / 100) * preview.width},${(p.y / 100) * preview.height}`,
                    )
                    .join(" ")}
                  fill="none"
                  stroke={selected?.kind === "draw" ? selected.colour : EDIT_DEFAULTS.draw.colour}
                  strokeWidth={
                    selected?.kind === "draw"
                      ? selected.strokeWidth
                      : EDIT_DEFAULTS.draw.strokeWidth
                  }
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>
          </div>
        )}
      </CanvasStage>

      <StatStrip
        stats={[
          { label: `PAGE ${currentPage}`, value: pageLabel, tone: "neutral" },
          { label: "MARKS HERE", value: `${pageEdits.length}` },
          {
            label: "SELECTED",
            value: selected ? EDIT_LABEL[selected.kind].toUpperCase() : "NONE",
            tone: "neutral",
          },
          {
            label: "THIS PAGE",
            value: pageIsDeleted ? "DELETED" : "KEPT",
            tone: pageIsDeleted ? "accent" : "neutral",
          },
          {
            label: "PAGES OUT",
            value: pageCount ? `${pagesOut} OF ${pageCount}` : "—",
            tone: "neutral",
          },
        ]}
      />

      {/*
        The sentence the registry copy is not allowed to carry alone, next to
        the button, in the place a reader looks first. Both halves are facts
        about the engine, and both are the ones a person arriving from a word
        processor assumes the other way round.
      */}
      <CanvasFootnote>
        The text already in this PDF cannot be edited — a page holds glyphs at fixed
        coordinates, not paragraphs. You add new marks over it, and they are painted in
        permanently.
      </CanvasFootnote>

      <CanvasFootnote>
        Whiteout is paint, not redaction — the covered text is still in the file and still
        copyable. The dashed outlines are guides and are not drawn into the download.
      </CanvasFootnote>

      <CanvasFootnote>
        {pageIsDeleted
          ? "This page is marked for deletion — its marks will not be drawn. Press Keep this page to put it back."
          : drawArmed
            ? "Drag on the page to draw a line · each drag is one mark · freehand is the one verb a keyboard cannot draw"
            : selected
              ? "Drag on the page to place the selected mark · a whiteout drag sets its size · or type its position in the fields"
              : "Add a mark, then drag on the page to place it — or type its position in the fields"}
      </CanvasFootnote>

      {wouldEmptyDocument && (
        <WarningMessage
          message={`All ${pageCount} pages are marked for deletion. A PDF with no pages cannot be opened by any reader, so leave at least one page behind.`}
        />
      )}

      {characterMessage && <WarningMessage message={characterMessage} />}

      {emptyText && !characterMessage && (
        <WarningMessage message="One of your text marks is empty. Empty text draws nothing at all, so type its wording or remove the mark." />
      )}

      {imagelessMark && (
        <WarningMessage message="One of your image marks has no picture yet. Choose a PNG or JPEG for it, or remove the mark." />
      )}

      {strandedEdits > 0 && !wouldEmptyDocument && (
        <WarningMessage
          message={`${strandedEdits} mark${strandedEdits === 1 ? "" : "s"} sit on a page you have marked for deletion, so ${strandedEdits === 1 ? "it" : "they"} will not be drawn. Keep that page to bring ${strandedEdits === 1 ? "it" : "them"} back.`}
        />
      )}

      {selected?.image?.reencoded && (
        <WarningMessage
          message={
            selected.image.type === "image/jpeg"
              ? `This photo carried an EXIF Orientation of ${selected.image.orientation}, which a PDF reader ignores, so it was redrawn upright and re-encoded as JPEG at quality ${Math.round(REENCODE_JPEG_QUALITY * 100)}. That costs one generation of JPEG quality.`
              : `This PNG carried an EXIF Orientation of ${selected.image.orientation}, which a PDF reader ignores, so it was redrawn upright before being embedded. PNG re-encoding is lossless, so no detail was lost; the metadata chunks did not survive the redraw.`
          }
        />
      )}

      {imageError && <ErrorMessage message={imageError} />}
      {error && <ErrorMessage message={error} />}
    </div>
  );
}
