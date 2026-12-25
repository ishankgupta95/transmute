"use client";

import Link from "next/link";
import { DownloadButton } from "@/components/tools/DownloadButton";
import { ToolActions, ToolAdvanced, ToolAside, ToolAsideSection, ToolChoice, ToolDone, ToolOutput, ToolResetLink, ToolSlider } from "@/components/tools/ToolAside";
import { ToolControl, ToolControlGroup, ToolProgress } from "@/components/tools/ToolControls";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { chipClass } from "@/components/workspace/shared";
import { cn } from "@/lib/utils/cn";
import {
  EDIT_LABEL,
  INK_SWATCHES,
  TEXT_LINE_HEIGHT_PT,
} from "./model";
import type { PdfEditor } from "./usePdfEditor";

const FIELD_CLASS =
  "w-full rounded-md border border-border bg-bg-elevated px-2.5 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45";

const HINT_CLASS = "font-body text-[12px] leading-[1.5] text-text-muted";

const LINK_CLASS =
  "cursor-pointer self-start rounded-sm text-xs text-accent transition-colors hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-text-muted";

/** The right-hand rail, a bottom sheet on phones. */
export function PdfEditorControls({ editor, file }: { editor: PdfEditor; file: File }) {
  const {
    fileInputRef,
    invalidate,
    handleReset,
    selected,
    pageIsDeleted,
    updateSelected,
    moveSelectedTo,
    addEdit,
    removeSelected,
    clearEdits,
    undo,
    togglePageDeleted,
    openImagePicker,
    handleImagePicked,
    liveEdits,
    handleApply,
    canRun,
    pagesOut,
    originOf,
    pageCount,
    pageNumber,
    setPageNumber,
    preview,
    edits,
    deleted,
    selectedId,
    setSelectedId,
    drawArmed,
    setDrawArmed,
    setDraft,
    setDragStart,
    history,
    status,
    result,
    elapsed,
  } = editor;

  return (
    <ToolAside
      footer={
        <>
          {(status === "loading" || status === "processing") && (
            <ToolProgress
              phase={status === "loading" ? "RENDERING PAGE" : "APPLYING EDITS"}
              percent={null}
              label={status === "loading" ? "Rendering page" : "Applying edits"}
            />
          )}
          {elapsed && <ToolDone elapsed={elapsed} />}
          {result ? (
            <DownloadButton
              blob={result}
              fileName={file.name.replace(/\.pdf$/i, "-edited.pdf")}
              className="w-full justify-center"
            />
          ) : (
            <ToolActions
              primaryLabel={status === "processing" ? "Applying…" : "Apply edits"}
              onPrimary={handleApply}
              primaryDisabled={!canRun}
            />
          )}
          <ToolResetLink onClick={handleReset} label="Start over" />
        </>
      }
    >
      <ToolControlGroup>
        <ToolControl label="PAGE">
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={pageCount || undefined}
              value={pageNumber}
              onChange={(e) => {
                invalidate();
                const wanted = Math.max(1, Math.round(Number(e.target.value) || 1));
                const next = pageCount > 0 ? Math.min(pageCount, wanted) : wanted;
                setPageNumber(next);
                setDraft(null);
                setDragStart(null);
                // A mark selected on the page you just left would leave the
                // PLACE fields editing something nobody can see — typing a
                // number and watching nothing move. Turning the page drops
                // the selection unless the mark is on the new page too.
                const held = edits.find((mark) => mark.id === selectedId);
                if (held && held.page !== next) setSelectedId(null);
              }}
              aria-label="Page to edit"
              disabled={status === "processing"}
              className={cn(FIELD_CLASS, "w-24")}
            />
            <span className={HINT_CLASS}>
              of {pageCount || "—"}
            </span>
          </div>
          <button
            type="button"
            onClick={togglePageDeleted}
            disabled={status === "processing" || pageCount === 0}
            className={chipClass(
              pageIsDeleted,
              "self-start rounded-[6px] px-2.5 py-[7px] text-[12.5px] disabled:cursor-not-allowed disabled:opacity-45",
            )}
            aria-pressed={pageIsDeleted}
          >
            {pageIsDeleted ? "Keep this page" : "Delete this page"}
          </button>
          <span className={HINT_CLASS}>
            Marks stay with the page you put them on, so you can work through several pages
            and apply them all in one pass. Deleted pages are removed after the marks are
            drawn.
          </span>
          {deleted.length > 0 && (
            <div className="flex flex-wrap gap-[5px]" role="group" aria-label="Pages marked for deletion">
              {deleted.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    invalidate();
                    setPageNumber(p);
                  }}
                  disabled={status === "processing"}
                  className={chipClass(
                    true,
                    "rounded-[6px] px-2 py-[6px] text-[12px] disabled:opacity-45",
                  )}
                >
                  {`Page ${p} · deleted`}
                </button>
              ))}
            </div>
          )}
        </ToolControl>

        <ToolControl label="ADD A MARK">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => addEdit("text")}
              disabled={status === "processing" || !preview || pageIsDeleted}
              className={chipClass(
                false,
                "rounded-[6px] px-1 py-[7px] text-[12.5px] text-text-muted disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              Add text
            </button>
            <button
              type="button"
              onClick={() => openImagePicker(null)}
              disabled={status === "processing" || !preview || pageIsDeleted}
              className={chipClass(
                false,
                "rounded-[6px] px-1 py-[7px] text-[12.5px] text-text-muted disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              Add image
            </button>
            <button
              type="button"
              onClick={() => addEdit("whiteout")}
              disabled={status === "processing" || !preview || pageIsDeleted}
              className={chipClass(
                false,
                "rounded-[6px] px-1 py-[7px] text-[12.5px] text-text-muted disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              Whiteout
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawArmed((armed) => !armed);
                setDragStart(null);
              }}
              aria-pressed={drawArmed}
              disabled={status === "processing" || !preview || pageIsDeleted}
              className={chipClass(
                drawArmed,
                cn(
                  "rounded-[6px] px-1 py-[7px] text-[12.5px] disabled:cursor-not-allowed disabled:opacity-45",
                  !drawArmed && "text-text-muted",
                ),
              )}
            >
              Draw
            </button>
          </div>
          <span className={HINT_CLASS}>
            {drawArmed
              ? "Drawing is on: every drag across the page becomes one ink stroke. Press Draw again to stop."
              : "Text, image and whiteout land at a default spot you then move. Draw arms the pen — a stroke needs a pointer."}
          </span>
          {/* Hidden on purpose: the two buttons above are the affordance, and
              both are ordinary buttons a keyboard reaches. */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg"
            className="hidden"
            onChange={(e) => {
              void handleImagePicked(e.target.files?.[0]);
              // Same file twice in a row must still fire `change`.
              e.target.value = "";
            }}
          />
        </ToolControl>

        <ToolControl label="MARKS">
          <div className="flex flex-wrap gap-[5px]" role="group" aria-label="Marks in this document">
            {edits.length === 0 ? (
              <span className={HINT_CLASS}>No marks yet.</span>
            ) : (
              edits.map((edit, i) => (
                <button
                  key={edit.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(edit.id);
                    setDrawArmed(false);
                    if (edit.page !== pageNumber) {
                      invalidate();
                      setPageNumber(edit.page);
                    }
                  }}
                  aria-pressed={edit.id === selectedId}
                  disabled={status === "processing"}
                  className={chipClass(
                    edit.id === selectedId,
                    cn(
                      "rounded-[6px] px-2 py-[7px] text-[12.5px] disabled:opacity-45",
                      edit.id !== selectedId && "text-text-muted",
                    ),
                  )}
                >
                  {`${i + 1} · ${EDIT_LABEL[edit.kind]} · p${edit.page}`}
                </button>
              ))
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={removeSelected}
              disabled={!selected || status === "processing"}
              className={LINK_CLASS}
            >
              Remove mark
            </button>
            <button
              type="button"
              onClick={undo}
              disabled={history.length === 0 || status === "processing"}
              className={LINK_CLASS}
            >
              Undo
            </button>
            <button
              type="button"
              onClick={clearEdits}
              disabled={(edits.length === 0 && deleted.length === 0) || status === "processing"}
              className={LINK_CLASS}
            >
              Clear all
            </button>
          </div>
          <span className={HINT_CLASS}>
            Clear all drops every mark <em>and</em> un-deletes every page. Undo steps back
            through marks added, removed and cleared, and through pages deleted — nudging a
            number or dragging a mark is not a separate step.
          </span>
        </ToolControl>

        {selected && (
          <ToolControl label="PLACE">
            {/*
              These fields ARE the stored mark, in percent of the page as
              displayed. Dragging on the page writes the same numbers, which
              is why the two can never disagree — and why every mark except a
              freehand stroke can be placed to the point without a pointer.
              A stroke's X and Y are its bounding box's corner, so typing
              into them TRANSLATES the whole stroke.
            */}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex min-w-0 flex-col gap-1">
                <span className="font-body text-[12px] text-text-muted">X %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={originOf.x}
                  onChange={(e) => moveSelectedTo(Number(e.target.value), originOf.y)}
                  aria-label="Mark x position as a percentage of the page"
                  disabled={status === "processing"}
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1">
                <span className="font-body text-[12px] text-text-muted">Y %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={originOf.y}
                  onChange={(e) => moveSelectedTo(originOf.x, Number(e.target.value))}
                  aria-label="Mark y position as a percentage of the page"
                  disabled={status === "processing"}
                  className={FIELD_CLASS}
                />
              </label>
              {(selected.kind === "whiteout" || selected.kind === "image") && (
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="font-body text-[12px] text-text-muted">Width %</span>
                  <input
                    type="number"
                    min={0.5}
                    max={100}
                    step={0.5}
                    value={selected.width}
                    onChange={(e) => updateSelected({ width: Number(e.target.value) })}
                    aria-label="Mark width as a percentage of the page width"
                    disabled={status === "processing"}
                    className={FIELD_CLASS}
                  />
                </label>
              )}
              {selected.kind === "whiteout" && (
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="font-body text-[12px] text-text-muted">Height %</span>
                  <input
                    type="number"
                    min={0.5}
                    max={100}
                    step={0.5}
                    value={selected.height}
                    onChange={(e) => updateSelected({ height: Number(e.target.value) })}
                    aria-label="Mark height as a percentage of the page height"
                    disabled={status === "processing"}
                    className={FIELD_CLASS}
                  />
                </label>
              )}
            </div>
            <span className={HINT_CLASS}>
              {selected.kind === "text"
                ? "Percentages of the page as displayed, from its top-left corner. X and Y are where the first line's baseline starts, and the text runs right from there."
                : selected.kind === "draw"
                  ? "X and Y are the top-left corner of the stroke's bounding box, so changing them slides the whole stroke without reshaping it."
                  : selected.kind === "image"
                    ? "Percentages of the page as displayed, from its top-left corner. Width is a share of the page width and the height follows the picture's own proportions, so nothing is stretched."
                    : "Percentages of the page as displayed, measured from its top-left corner — so the same numbers hold whatever size the page is."}
            </span>
          </ToolControl>
        )}

        {selected?.kind === "text" && (
          <ToolControl label="TEXT">
            <textarea
              value={selected.text}
              onChange={(e) => updateSelected({ text: e.target.value })}
              rows={3}
              aria-label="Text to draw on the page"
              disabled={status === "processing"}
              className={cn(FIELD_CLASS, "resize-y font-body leading-[1.45]")}
            />
            <label className="flex items-center justify-between gap-3 font-body text-[13px] text-neutral-300">
              Size in points
              <input
                type="number"
                min={4}
                max={144}
                step={1}
                value={selected.fontSize}
                onChange={(e) => updateSelected({ fontSize: Number(e.target.value) })}
                aria-label="Text size in points"
                disabled={status === "processing"}
                className={cn(FIELD_CLASS, "w-24")}
              />
            </label>
            <label className="flex items-center justify-between gap-3 font-body text-[13px] text-neutral-300">
              Bold
              <input
                type="checkbox"
                checked={selected.bold}
                onChange={(e) => updateSelected({ bold: e.target.checked })}
                aria-label="Draw this text in bold"
                disabled={status === "processing"}
                className="size-4 rounded-sm border-border accent-accent"
              />
            </label>
            <span className={HINT_CLASS}>
              Helvetica, or Helvetica-Bold. Nothing is wrapped for you — press Enter where a
              line should break. Extra lines land {TEXT_LINE_HEIGHT_PT} points below the one
              before whatever size you pick, so above {TEXT_LINE_HEIGHT_PT} pt they start to
              overlap. The preview spaces them the same way.
            </span>
          </ToolControl>
        )}

        {selected?.kind === "image" && (
          <ToolControl label="IMAGE">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[12px] break-all text-neutral-300">
                {selected.image ? selected.image.name : "No picture chosen yet"}
              </span>
              {selected.image && (
                <span className={HINT_CLASS}>
                  {selected.image.width} × {selected.image.height} px ·{" "}
                  {formatFileSize(selected.image.sourceSize)} ·{" "}
                  {selected.image.type === "image/png" ? "PNG" : "JPEG"}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => openImagePicker(selected.id)}
              disabled={status === "processing"}
              className={LINK_CLASS}
            >
              {selected.image ? "Replace image" : "Choose an image"}
            </button>
            <span className={HINT_CLASS}>
              PNG and JPEG only — those are the two formats a PDF can hold without being
              re-encoded. A PNG&apos;s transparency is kept.
            </span>
          </ToolControl>
        )}

        {selected?.kind === "draw" && (
          <ToolControl label="INK">
            <label className="flex items-center justify-between gap-3 font-body text-[13px] text-neutral-300">
              Thickness in points
              <input
                type="number"
                min={0.25}
                max={24}
                step={0.25}
                value={selected.strokeWidth}
                onChange={(e) => updateSelected({ strokeWidth: Number(e.target.value) })}
                aria-label="Ink thickness in points"
                disabled={status === "processing"}
                className={cn(FIELD_CLASS, "w-24")}
              />
            </label>
            <span className={HINT_CLASS}>
              A stroke is drawn as {selected.points.length} round-capped segments, one per
              point recorded while you dragged. Points closer together than a third of a
              percent of the page are dropped, which keeps the file small without a visible
              difference.
            </span>
          </ToolControl>
        )}

        {selected && selected.kind !== "whiteout" && (
          /* An image has no colour of its own to set, so the heading says
             what the block actually contains rather than promising a swatch
             row that is not there. */
          <ToolControl label={selected.kind === "image" ? "OPACITY" : "COLOUR"}>
            {selected.kind !== "image" ? (
              <>
                <ToolChoice
                  label="Mark colour"
                  fill
                  value={selected.colour}
                  onChange={(v: string) => updateSelected({ colour: v })}
                  disabled={status === "processing"}
                  options={INK_SWATCHES.map((s) => ({ value: s.value as string, label: s.label }))}
                />
                <label className="flex items-center justify-between gap-3 font-body text-[13px] text-neutral-300">
                  Custom colour
                  <input
                    type="color"
                    value={selected.colour}
                    onChange={(e) => updateSelected({ colour: e.target.value })}
                    aria-label="Custom mark colour"
                    disabled={status === "processing"}
                    className="size-8 cursor-pointer rounded-sm border border-border"
                  />
                </label>
              </>
            ) : null}
            <ToolSlider
              label="Opacity"
              display={`${selected.opacity}%`}
              hint="Applies to the whole mark."
              min={5}
              max={100}
              step={5}
              value={selected.opacity}
              onChange={(v) => updateSelected({ opacity: v })}
              disabled={status === "processing"}
            />
          </ToolControl>
        )}

        {selected?.kind === "whiteout" && (
          <ToolControl label="COVER">
            <span className={HINT_CLASS}>
              A whiteout is an opaque white rectangle, so it has no colour or opacity to set —
              a see-through cover is not a cover. On a page with a coloured or textured
              background it will read as a white box, because that is exactly what it is.
            </span>
          </ToolControl>
        )}
      </ToolControlGroup>

      <ToolAsideSection label="WHAT THIS CANNOT DO">
        <span className={HINT_CLASS}>
          <strong>It cannot edit the text that is already there.</strong> A PDF page is a list
          of drawing instructions — glyphs placed at fixed coordinates — with no paragraphs and
          no reflow. There is nothing to click into and retype, and no tool built on these
          libraries can put it back together after a change. What you can do is cover the old
          wording with a whiteout and draw the new wording on top; that is the whole workflow
          this page supports.
        </span>
        <span className={HINT_CLASS}>
          <strong>Whiteout is not redaction.</strong> It paints an opaque rectangle over the
          page. The text underneath is still in the file, still selectable and still copyable by
          anything that reads the content stream. If nobody may ever recover it, use{" "}
          <Link href="/redact-pdf" className="text-accent hover:text-accent-hover">
            Redact PDF
          </Link>{" "}
          instead, which rebuilds every page as a picture.
        </span>
        <span className={HINT_CLASS}>
          <strong>The marks are painted into the page.</strong> They are drawn into the page&apos;s
          own content rather than attached as PDF annotation objects, so a reader shows no
          comment to click, no author, no reply and no Delete. Undo works here, before you press
          the button; after you download, taking a mark out again means editing the page itself.
        </span>
      </ToolAsideSection>

      <ToolAsideSection label="KEYBOARD">
        <span className={HINT_CLASS}>
          Adding a mark, choosing its page, deleting a page, selecting a mark, removing one and
          undoing are all ordinary buttons. Text, image and whiteout marks are placed by the X,
          Y, Width and Height fields, which hold the same numbers a drag writes — so those three
          verbs need no pointer at all, and an existing stroke can be slid across the page from
          the fields too.
        </span>
        <span className={HINT_CLASS}>
          <strong>Freehand is the exception.</strong> Drawing a line means tracing a path, and
          there is no honest keyboard equivalent — this page will not pretend otherwise. Every
          other verb is fully operable without a mouse.
        </span>
      </ToolAsideSection>

      <ToolAsideSection label="WHAT DOES NOT CHANGE">
        {/*
          Every clause is something the ops demonstrably do not do. `stampPdf`
          appends drawing operators to a page's content and saves — it never
          touches a page box, the page tree, a font already in the file or an
          image XObject. `deletePdfPages` is different in kind: it grafts the
          surviving pages into a NEW document with `copyPages`, and that graft
          does not carry `/Outlines`. Deliberately NOT claiming the untouched
          pages come back "byte for byte": pdf-lib re-serialises the whole
          document on save, and that is a claim this component has not
          measured.
        */}
        <span className={HINT_CLASS}>
          Marks are added to a page and nothing is taken away: page sizes and page order are
          untouched, existing text stays selectable and searchable, and no image in the file is
          re-encoded.
        </span>
        <span className={HINT_CLASS}>
          {deleted.length > 0
            ? "Because you are deleting pages, the document is rebuilt from the pages you keep. Those pages are copied whole — fonts, images and formatting survive exactly — but bookmarks and the document outline are not carried over."
            : "Delete a page and the document is rebuilt from the pages you keep: they are copied whole, but bookmarks and the document outline are not carried over. Marking up without deleting anything re-saves the file instead and keeps them."}
        </span>
      </ToolAsideSection>

      <ToolAsideSection label="OUTPUT">
        <ToolOutput
          rows={[
            ["Pages out", pageCount ? `${pagesOut} of ${pageCount}` : "—"],
            ["Out", result ? formatFileSize(result.size) : "—"],
            ["Marks", `${liveEdits.length}`],
            ["Pages deleted", `${deleted.length}`],
          ]}
        />
      </ToolAsideSection>

      <ToolAdvanced
        rows={[
          ["Existing text", "NOT EDITABLE"],
          ["Marks", "Drawn into the page"],
          ["Annotation objects", "NONE WRITTEN"],
          ["Whiteout", "Paint · not redaction"],
          ["Text font", "HELVETICA · WINANSI"],
          ["Text line spacing", `${TEXT_LINE_HEIGHT_PT} PT FIXED`],
          ["Placement", "% of page as displayed"],
          ["Order", "Marks first, then deletions"],
        ]}
      />
    </ToolAside>
  );
}
