"use client";

import { DropZone } from "@/components/tools/DropZone";
import { PdfEditorControls } from "./pdf-editor/PdfEditorControls";
import { PdfEditorPage } from "./pdf-editor/PdfEditorPage";
import { usePdfEditor } from "./pdf-editor/usePdfEditor";

/*
  PDF EDITOR — five verbs, and one sentence the whole page is built around.

  THE SENTENCE: **the text already in your PDF cannot be edited here.** Not
  "not yet", not "only for some files". A PDF page is a content stream of
  drawing operators — "set font F1 at 11 pt, move to (72, 698), show these
  glyphs" — with no paragraphs, no line boxes and no reflow model. Nothing in
  this repo's dependency set (pdf-lib for writing, pdfjs-dist for rendering)
  can find the sentence a glyph belongs to, delete it and re-lay-out what
  follows. Adobe's own free tier cannot do it either. A reader who arrives here
  expecting Word-for-PDFs and is not told IMMEDIATELY has been misled, so the
  claim is refused on the canvas, in the rail, in the FAQ and in the registry
  copy rather than only in prose below the fold.

  What this page really is: five things you can ADD TO or REMOVE FROM a
  document, all of which the engine can do exactly.

    add text   → PdfTextStamp   (drawText, Helvetica/Helvetica-Bold)
    add image  → PdfImageStamp  (embedPng / embedJpg + drawImage)
    whiteout   → PdfRectStamp   fill #ffffff, opacity 1 — PAINT, NOT REDACTION
    freehand   → PdfPathStamp   (a round-capped polyline, drawn segment by segment)
    delete page → deletePdfPages

  TWO OPS, IN ONE ORDER THAT MATTERS. `stampPdf` runs FIRST and `deletePdfPages`
  second, because every stamp's `pages` is a 0-based index into the document as
  it stands when the op runs. Deleting first would shift every index after the
  hole and land marks on the wrong pages. See `handleApply`.
*/

export function PdfEditorUI() {
  const editor = usePdfEditor();
  const { file } = editor;

  if (!file) return <DropZone accept=".pdf" onFiles={editor.handleFiles} label="Drop a PDF to edit" />;

  return (
    <>
      <PdfEditorPage editor={editor} file={file} />
      <PdfEditorControls editor={editor} file={file} />
    </>
  );
}
