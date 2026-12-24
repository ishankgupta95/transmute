"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { deletePdfPages, loadPdfjsDocument, renderPageFromDoc, stampPdf, type PdfStamp } from "@/lib/tools/pdf-engine";
import { normaliseRotation, unsupportedStampCharacters } from "@/lib/tools/pdf-stamp-core";
import { readImageOrientation } from "@/lib/tools/image-orientation";
import { canvasToBlob, loadImage } from "@/lib/tools/canvas-utils";
import {
  EDIT_DEFAULTS,
  type Edit,
  type EditImage,
  type EditKind,
  MAX_STROKE_POINTS,
  MIN_DRAG_PERCENT,
  MIN_STROKE_STEP,
  type PdfjsDocument,
  type Point,
  type Preview,
  REENCODE_JPEG_QUALITY,
  type Snapshot,
  clampFraction,
  describeCharacter,
  editOrigin,
  moveEditTo,
  normaliseEdit,
  rectBetween,
  sniffImageType,
  strokeBounds,
} from "./model";

/** Everything the editor knows and can do. The page and the controls only draw it. */
export function usePdfEditor() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [edits, setEdits] = useState<Edit[]>([]);
  /** 1-based page numbers marked for removal. */
  const [deleted, setDeleted] = useState<number[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [drawArmed, setDrawArmed] = useState(false);
  const [draft, setDraft] = useState<Point[] | null>(null);
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [imageError, setImageError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "processing" | "done" | "error">(
    "idle",
  );
  const [result, setResult] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The doc pins a "Done in 1.4 s" card above the primary once a run
  // finishes. Timed for real; cleared the moment the edit list changes.
  const [elapsed, setElapsed] = useState<string | null>(null);

  const nextIdRef = useRef(1);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Which mark a picked image is for; null means "make a new one". */
  const imageTargetRef = useRef<number | null>(null);
  /** Live stroke, kept off state so a pointermove is one setState, not two. */
  const strokeRef = useRef<Point[]>([]);

  /*
    ONE pdfjs parse per FILE, not per page.

    A tool called an editor invites page-flipping, and re-reading the whole
    file and re-parsing its object graph on every page change is seconds of
    work for a document of any size. The proxy is cached against the File
    object that produced it and destroyed when that identity changes or the
    component unmounts. The cache is only ever touched from inside an effect or
    a handler — never during render, which `react-hooks/refs` forbids.
  */
  const docCacheRef = useRef<{ key: File; doc: PdfjsDocument } | null>(null);

  useEffect(
    () => () => {
      void docCacheRef.current?.doc.loadingTask.destroy();
      docCacheRef.current = null;
    },
    [],
  );

  /*
    Every object URL this component ever makes, revoked together at unmount.

    Deliberately NOT revoked when a mark is removed: Undo can bring that mark
    back, and a resurrected mark pointing at a revoked URL is a broken picture
    on the canvas with a perfectly valid download behind it. The bytes are held
    by the mark anyway, so the URL is the cheap half.
  */
  const objectUrlsRef = useRef<string[]>([]);
  useEffect(
    () => () => {
      for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
      objectUrlsRef.current = [];
    },
    [],
  );

  /*
    The app-wide "stale-result invalidation" contract, with the fence the plain
    version is missing. Clearing `result` alone is inert while a run is in
    flight — there is nothing to clear yet — and both `stampPdf` and
    `deletePdfPages` run in the pool worker, so the whole surface stays
    editable for the length of a run. Move a mark mid-run and the finished
    bytes would describe a page that is no longer anywhere on screen. A run
    claims the token before its first await and commits nothing unless it still
    holds it.
  */
  const runToken = useRef(0);

  const invalidate = useCallback(() => {
    runToken.current += 1;
    setResult(null);
    setElapsed(null);
    setError(null);
    setStatus((s) => (s === "done" || s === "processing" || s === "error" ? "idle" : s));
  }, []);

  /** Snapshot BEFORE a structural change, so Undo has somewhere to go back to. */
  const pushHistory = useCallback(() => {
    setHistory((h) => [...h.slice(-29), { edits, deleted }]);
  }, [deleted, edits]);

  const handleFiles = useCallback(
    (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setFile(f);
      setPageCount(0);
      setPageNumber(1);
      setPreview(null);
      setEdits([]);
      setDeleted([]);
      setHistory([]);
      setSelectedId(null);
      setDrawArmed(false);
      setDraft(null);
      setDragStart(null);
      setImageError(null);
      invalidate();
    },
    [invalidate],
  );

  const handleReset = useCallback(() => {
    setFile(null);
    setPageCount(0);
    setPageNumber(1);
    setPreview(null);
    setEdits([]);
    setDeleted([]);
    setHistory([]);
    setSelectedId(null);
    setDrawArmed(false);
    setDraft(null);
    setDragStart(null);
    setImageError(null);
    invalidate();
  }, [invalidate]);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    (async () => {
      try {
        // Inside the async body, not beside it: `react-hooks/set-state-in-effect`
        // rejects a setState in the effect body itself, and the phase readout
        // is exactly the kind of "an external system is busy" signal an effect
        // is allowed to publish. Nothing has awaited yet, so it still lands in
        // the same commit a bare call would have.
        setStatus("loading");
        let entry = docCacheRef.current;
        if (!entry || entry.key !== file) {
          const opened = await loadPdfjsDocument(await file.arrayBuffer());
          if (cancelled) {
            await opened.loadingTask.destroy();
            return;
          }
          if (docCacheRef.current && docCacheRef.current.key !== file) {
            void docCacheRef.current.doc.loadingTask.destroy();
          }
          entry = { key: file, doc: opened };
          docCacheRef.current = entry;
        }
        const total = entry.doc.numPages;
        const target = Math.min(Math.max(1, pageNumber), total);
        const page = await entry.doc.getPage(target);
        const visual = page.getViewport({ scale: 1 });
        // Big enough to place a mark on one line of type, capped so a tabloid
        // sheet does not become a 20 MB data URL held in React state.
        const scale = Math.min(2.5, Math.max(0.75, 1000 / visual.width));
        const canvas = await renderPageFromDoc(entry.doc, target, scale);
        if (cancelled) return;
        setPageCount(total);
        // The field has to agree with the page on screen. A number typed
        // before the document was open can be past the end, and the render
        // silently falls back to the last page — leaving the rail claiming
        // page 999. Writing the clamped value back converges in one extra
        // pass, because clamping it again is a no-op.
        if (target !== pageNumber) setPageNumber(target);
        setPreview({
          url: canvas.toDataURL("image/jpeg", 0.9),
          width: visual.width,
          height: visual.height,
          rotation: normaliseRotation(page.rotate),
          page: target,
        });
        setStatus("idle");
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to render this page");
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file, pageNumber]);

  const selected = edits.find((e) => e.id === selectedId) ?? null;
  const currentPage = preview?.page ?? pageNumber;
  const pageIsDeleted = deleted.includes(currentPage);

  const updateSelected = useCallback(
    (patch: Partial<Edit>) => {
      invalidate();
      setEdits((list) =>
        list.map((e) => (e.id === selectedId ? normaliseEdit({ ...e, ...patch }) : e)),
      );
    },
    [invalidate, selectedId],
  );

  const moveSelectedTo = useCallback(
    (x: number, y: number) => {
      invalidate();
      setEdits((list) => list.map((e) => (e.id === selectedId ? moveEditTo(e, x, y) : e)));
    },
    [invalidate, selectedId],
  );

  const addEdit = useCallback(
    (kind: EditKind, image: EditImage | null = null) => {
      const id = nextIdRef.current;
      nextIdRef.current += 1;
      pushHistory();
      invalidate();
      setEdits((list) => [
        ...list,
        normaliseEdit({ id, kind, page: currentPage, ...EDIT_DEFAULTS[kind], image }),
      ]);
      setSelectedId(id);
      setDrawArmed(false);
      return id;
    },
    [currentPage, invalidate, pushHistory],
  );

  const removeSelected = useCallback(() => {
    if (selectedId === null) return;
    pushHistory();
    invalidate();
    setEdits((list) => list.filter((e) => e.id !== selectedId));
    setSelectedId(null);
  }, [invalidate, pushHistory, selectedId]);

  const clearEdits = useCallback(() => {
    pushHistory();
    invalidate();
    setEdits([]);
    setDeleted([]);
    setSelectedId(null);
    setDrawArmed(false);
  }, [invalidate, pushHistory]);

  const undo = useCallback(() => {
    if (history.length === 0) return;
    const last = history[history.length - 1];
    invalidate();
    setEdits(last.edits);
    setDeleted(last.deleted);
    setSelectedId(null);
    setDrawArmed(false);
    setHistory(history.slice(0, -1));
  }, [history, invalidate]);

  const togglePageDeleted = useCallback(() => {
    pushHistory();
    invalidate();
    setDeleted((list) =>
      list.includes(currentPage)
        ? list.filter((p) => p !== currentPage)
        : [...list, currentPage].sort((a, b) => a - b),
    );
  }, [currentPage, invalidate, pushHistory]);

  /* ── Images ─────────────────────────────────────────────────────────────── */

  /*
    Turn a picked file into bytes the engine can embed and a preview that shows
    the same picture.

    The EXIF arm is the load-bearing half, and it is a trap this repo has
    written down: `<img>` and `createImageBitmap` both APPLY the Orientation
    tag, so `naturalWidth`/`naturalHeight` are the size a person SEES, while
    `embedPng`/`embedJpg` take `/Width` and `/Height` from the stored sample
    grid and ignore the tag entirely. Where the two differ, the picture is
    redrawn through a canvas at its displayed size — a canvas writes no EXIF,
    so the bytes that reach the engine are tagged nothing and stored the way
    they look. A JPEG pays one re-encode for that, which the canvas says out
    loud rather than leaving to be discovered in the output.
  */
  const prepareImage = useCallback(async (picked: File): Promise<EditImage> => {
    const raw = new Uint8Array(await picked.arrayBuffer());
    const type = sniffImageType(raw);
    if (!type) {
      throw new Error(
        "This editor can place PNG and JPEG images, which are the two formats a PDF can hold directly. This file is neither — convert it first.",
      );
    }
    const orientation = readImageOrientation(raw, type);
    const decoded = await loadImage(new Blob([raw as BlobPart], { type }));
    const width = decoded.naturalWidth;
    const height = decoded.naturalHeight;
    if (!width || !height) throw new Error("This image could not be decoded.");

    const remember = (url: string) => {
      objectUrlsRef.current.push(url);
      return url;
    };

    if (orientation === 1) {
      // Nothing to correct, so the original bytes go in untouched — no
      // re-encode, no generational loss, and a PNG keeps its exact pixels.
      return {
        name: picked.name,
        bytes: raw,
        type,
        url: remember(URL.createObjectURL(new Blob([raw as BlobPart], { type }))),
        width,
        height,
        sourceSize: picked.size,
        orientation,
        reencoded: false,
      };
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser would not give us a canvas to redraw the image on.");
    ctx.drawImage(decoded, 0, 0, width, height);
    const blob = await canvasToBlob(
      canvas,
      type,
      type === "image/jpeg" ? REENCODE_JPEG_QUALITY : undefined,
    );
    return {
      name: picked.name,
      bytes: new Uint8Array(await blob.arrayBuffer()),
      type,
      url: remember(URL.createObjectURL(blob)),
      width,
      height,
      sourceSize: picked.size,
      orientation,
      reencoded: true,
    };
  }, []);

  const openImagePicker = useCallback((targetId: number | null) => {
    imageTargetRef.current = targetId;
    setImageError(null);
    fileInputRef.current?.click();
  }, []);

  const handleImagePicked = useCallback(
    async (picked: File | undefined) => {
      if (!picked) return;
      const target = imageTargetRef.current;
      try {
        const prepared = await prepareImage(picked);
        if (target === null) {
          addEdit("image", prepared);
        } else {
          invalidate();
          setEdits((list) =>
            list.map((e) => (e.id === target ? { ...e, image: prepared } : e)),
          );
        }
      } catch (err) {
        setImageError(err instanceof Error ? err.message : "Could not read this image.");
      }
    },
    [addEdit, invalidate, prepareImage],
  );

  /* ── The placement surface ──────────────────────────────────────────────── */

  /**
   * Screen point → percent of the displayed page.
   *
   * The wrapper shrink-wraps the `<img>`, which is sized only by `max-width` /
   * `max-height`, so its box IS the picture: one uniform scale, no letterbox
   * to account for.
   */
  const pointToPercent = useCallback((e: ReactPointerEvent<HTMLDivElement>): Point | null => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    return {
      x: ((e.clientX - box.left) / box.width) * 100,
      y: ((e.clientY - box.top) / box.height) * 100,
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (status === "processing" || pageIsDeleted) return;
      const p = pointToPercent(e);
      if (!p) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Pointer capture is not universal and a gesture is not worth refusing
        // over it. What it buys is the `pointerup` from outside the frame;
        // without it the gesture ends at the next press instead. Every write
        // it makes still goes through `invalidate()`, so the worst case is a
        // mark that keeps following the pointer — never a download that stops
        // matching the mark on screen.
      }
      if (drawArmed) {
        strokeRef.current = [{ x: clampFraction(p.x / 100), y: clampFraction(p.y / 100) }];
        setDraft([p]);
        return;
      }
      if (!selected || selected.page !== currentPage) return;
      setDragStart(p);
      if (selected.kind !== "whiteout") moveSelectedTo(p.x, p.y);
    },
    [
      currentPage,
      drawArmed,
      moveSelectedTo,
      pageIsDeleted,
      pointToPercent,
      selected,
      status,
    ],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const p = pointToPercent(e);
      if (!p) return;
      if (draft) {
        const points = strokeRef.current;
        const last = points[points.length - 1];
        const next = { x: clampFraction(p.x / 100), y: clampFraction(p.y / 100) };
        if (points.length >= MAX_STROKE_POINTS) return;
        if (
          last &&
          Math.hypot((next.x - last.x) * 100, (next.y - last.y) * 100) < MIN_STROKE_STEP
        ) {
          return;
        }
        points.push(next);
        setDraft(points.map((q) => ({ x: q.x * 100, y: q.y * 100 })));
        return;
      }
      if (!dragStart || !selected) return;
      if (selected.kind !== "whiteout") {
        moveSelectedTo(p.x, p.y);
        return;
      }
      const rect = rectBetween(dragStart, p);
      // Below the threshold the gesture is still ambiguous — leave the mark
      // alone until `pointerup` decides whether it was a click or a drag.
      if (rect.width < MIN_DRAG_PERCENT || rect.height < MIN_DRAG_PERCENT) return;
      updateSelected(rect);
    },
    [dragStart, draft, moveSelectedTo, pointToPercent, selected, updateSelected],
  );

  const finishStroke = useCallback(() => {
    const points = strokeRef.current;
    strokeRef.current = [];
    setDraft(null);
    // One point is a click, not a stroke, and `drawStamp` draws nothing for a
    // path of fewer than two points — so it would be an invisible mark in the
    // list that made the primary look ready.
    if (points.length < 2) return;
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    pushHistory();
    invalidate();
    const box = strokeBounds(points);
    setEdits((list) => [
      ...list,
      {
        ...EDIT_DEFAULTS.draw,
        id,
        kind: "draw",
        page: currentPage,
        x: Math.round(box.x * 10) / 10,
        y: Math.round(box.y * 10) / 10,
        colour: selected?.kind === "draw" ? selected.colour : EDIT_DEFAULTS.draw.colour,
        strokeWidth:
          selected?.kind === "draw" ? selected.strokeWidth : EDIT_DEFAULTS.draw.strokeWidth,
        points,
      },
    ]);
    setSelectedId(id);
  }, [currentPage, invalidate, pushHistory, selected]);

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (draft) {
        finishStroke();
        return;
      }
      if (!dragStart || !selected) return;
      const p = pointToPercent(e);
      setDragStart(null);
      if (!p) return;
      if (selected.kind !== "whiteout") {
        moveSelectedTo(p.x, p.y);
        return;
      }
      const rect = rectBetween(dragStart, p);
      // A click, or a twitch while clicking: move the mark, keep its size.
      // Top-left rather than centre because that is what the X and Y fields
      // hold, and the two must describe the same corner.
      if (rect.width < MIN_DRAG_PERCENT || rect.height < MIN_DRAG_PERCENT) {
        moveSelectedTo(dragStart.x, dragStart.y);
        return;
      }
      updateSelected(rect);
    },
    [dragStart, draft, finishStroke, moveSelectedTo, pointToPercent, selected, updateSelected],
  );

  const handleGestureCancel = useCallback(() => {
    if (draft) finishStroke();
    setDragStart(null);
  }, [draft, finishStroke]);

  /* ── What can run ───────────────────────────────────────────────────────── */

  const pageEdits = edits.filter((e) => e.page === currentPage);
  const liveEdits = edits.filter((e) => !deleted.includes(e.page));
  const strandedEdits = edits.length - liveEdits.length;
  const emptyText = liveEdits.some((e) => e.kind === "text" && e.text.trim() === "");
  const imagelessMark = liveEdits.some((e) => e.kind === "image" && e.image === null);
  const wouldEmptyDocument = pageCount > 0 && deleted.length >= pageCount;

  /*
    The WinAnsi pre-flight, run on the SAME function the engine refuses with.

    `unsupportedStampCharacters` lives in `pdf-stamp-core.ts`, which has ZERO
    imports of any kind — that is the whole reason it was moved there, so a
    component can warn before the run without dragging pdf-lib's eager chunk
    into this page's bundle. The engine calls the same predicate and throws
    with the same set, so the check a user sees on keypress and the check that
    refuses the run cannot drift apart.
  */
  const badCharacters = (() => {
    // Numbered against `edits`, NOT `liveEdits`: the chips in the rail are
    // numbered by their position in the full list, and a message that counts
    // a shorter list points at the wrong chip the moment a page is deleted.
    for (const [index, edit] of edits.entries()) {
      if (edit.kind !== "text" || deleted.includes(edit.page)) continue;
      const bad = unsupportedStampCharacters(edit.text);
      if (bad.length > 0) return { index: index + 1, page: edit.page, bad };
    }
    return null;
  })();

  const characterMessage = badCharacters
    ? `Mark ${badCharacters.index} (page ${badCharacters.page}) contains ${badCharacters.bad
        .map(describeCharacter)
        .join(
          ", ",
        )}. Text is drawn with the standard PDF fonts, which cover Latin letters, digits and punctuation — including accents, curly quotes and the euro sign — and nothing else. Remove those characters, or place the wording as an image instead.`
    : null;

  const handleApply = useCallback(async () => {
    if (!file) return;
    // Claimed BEFORE the first await, and bumped by every control, every drag
    // and a file swap — a mismatch on the way out means "the edits this run
    // was for are gone", so the bytes are dropped rather than published.
    runToken.current += 1;
    const token = runToken.current;
    setStatus("processing");
    setError(null);
    setElapsed(null);
    setResult(null);
    const startedAt = performance.now();

    const stamps: PdfStamp[] = [];
    for (const edit of edits) {
      // A mark on a page that is about to go is not worth drawing. Stamping it
      // would be correct and invisible; skipping it keeps the content stream
      // honest about what is actually in the output.
      if (deleted.includes(edit.page)) continue;
      const pages = [edit.page - 1];
      const at = { x: edit.x / 100, y: edit.y / 100 };
      const opacity = edit.opacity / 100;
      // `rotate` is left at zero throughout: the engine ADDS the page's own
      // /Rotate (drawStamp composes `stamp.rotate + rotation`), so zero means
      // "upright as displayed" — which is what the preview draws.
      if (edit.kind === "text") {
        stamps.push({
          kind: "text",
          pages,
          at,
          opacity,
          rotate: 0,
          text: edit.text,
          size: edit.fontSize,
          colour: edit.colour,
          bold: edit.bold,
          behind: false,
          tile: false,
        });
      } else if (edit.kind === "whiteout") {
        stamps.push({
          kind: "rect",
          pages,
          at,
          // Opaque by definition. A translucent cover is not a cover.
          opacity: 1,
          rotate: 0,
          size: { width: edit.width / 100, height: edit.height / 100 },
          fill: "#ffffff",
          strokeWidth: 0,
        });
      } else if (edit.kind === "image" && edit.image) {
        stamps.push({
          kind: "image",
          pages,
          at,
          opacity,
          rotate: 0,
          bytes: edit.image.bytes,
          type: edit.image.type,
          widthFraction: edit.width / 100,
          behind: false,
          tile: false,
        });
      } else if (edit.kind === "draw" && edit.points.length >= 2) {
        stamps.push({
          kind: "path",
          pages,
          // A path ignores its anchor — each point is mapped independently —
          // but `at` is required, so it names the point the stroke starts at.
          at: { ...edit.points[0] },
          opacity,
          rotate: 0,
          points: edit.points.map((p) => ({ ...p })),
          stroke: edit.colour,
          strokeWidth: edit.strokeWidth,
        });
      }
    }

    try {
      // Typed as the union both ops accept: `file.arrayBuffer()` hands back an
      // ArrayBuffer and `stampPdf` a `Uint8Array<ArrayBufferLike>`, and pinning
      // the variable to whichever came first makes the reassignment a type
      // error rather than a conversion.
      let bytes: ArrayBuffer | Uint8Array = await file.arrayBuffer();
      /*
        ORDER IS LOAD-BEARING. Every stamp's `pages` is a 0-based index into
        the document AS IT STANDS when the op runs, so the marks go on first
        and the pages come out second. Deleting first would shift every index
        after the hole and land marks on the wrong pages.
      */
      if (stamps.length > 0) bytes = await stampPdf(bytes, stamps);
      if (deleted.length > 0) {
        bytes = await deletePdfPages(
          bytes,
          deleted.map((p) => p - 1).sort((a, b) => a - b),
        );
      }
      if (runToken.current !== token) return;
      setResult(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      // A small PDF finishes in tens of milliseconds; "Done in 0.0 s" reads
      // like a stopwatch that never started. Sub-second runs report ms.
      const ms = performance.now() - startedAt;
      setElapsed(ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
      setStatus("done");
    } catch (err) {
      // A superseded run's failure belongs to edits nobody is looking at.
      if (runToken.current !== token) return;
      // The engine's refusals already carry a sentence naming their reason —
      // the unsupported-character one names the characters. Re-wording it here
      // would only let the two drift.
      setError(err instanceof Error ? err.message : "Failed to apply these edits");
      setStatus("error");
    }
  }, [deleted, edits, file]);

  const hasWork = liveEdits.length > 0 || deleted.length > 0;
  const canRun =
    preview !== null &&
    hasWork &&
    !emptyText &&
    !imagelessMark &&
    !wouldEmptyDocument &&
    badCharacters === null &&
    status !== "processing" &&
    status !== "loading";

  const pageLabel = preview
    ? `${Math.round(preview.width)} × ${Math.round(preview.height)} PT`
    : "—";
  const pagesOut = pageCount > 0 ? pageCount - deleted.length : 0;

  const originOf = selected ? editOrigin(selected) : { x: 0, y: 0 };

  return {
    fileInputRef,
    invalidate,
    handleFiles,
    handleReset,
    selected,
    currentPage,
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
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleGestureCancel,
    pageEdits,
    liveEdits,
    strandedEdits,
    emptyText,
    imagelessMark,
    wouldEmptyDocument,
    characterMessage,
    handleApply,
    canRun,
    pageLabel,
    pagesOut,
    originOf,
    file,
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
    draft,
    setDraft,
    setDragStart,
    history,
    imageError,
    status,
    result,
    error,
    elapsed,
  };
}

export type PdfEditor = ReturnType<typeof usePdfEditor>;
