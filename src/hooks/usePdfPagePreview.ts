"use client";

import { useEffect, useRef, useState } from "react";
import type { loadPdfjsDocument } from "@/lib/tools/pdf-engine";
import { isAbortError } from "@/lib/utils/abort";

type PdfjsDocument = Awaited<ReturnType<typeof loadPdfjsDocument>>;

export interface PdfPageView {
  url: string;
  /** Displayed size in points. */
  width: number;
  height: number;
  page: number;
  pageCount: number;
}

/** Longest side of the preview raster. Enough to read body text when fitted. */
const PREVIEW_LONGEST_PX = 1600;

/**
 * One page of a PDF as a picture, through the same renderer the redaction
 * export uses.
 *
 * `view` is null whenever the picture on hand is not of the page and file asked
 * for. Returning the previous page while the next one renders would let someone
 * draw a box on page 1's picture and have it recorded against page 2.
 */
export function usePdfPagePreview(
  source: Blob | null,
  page: number,
): { view: PdfPageView | null; error: string | null } {
  const [shown, setShown] = useState<{ source: Blob; view: PdfPageView } | null>(null);
  const [failure, setFailure] = useState<{ source: Blob; page: number; message: string } | null>(null);
  const openRef = useRef<{ source: Blob; doc: Promise<PdfjsDocument> } | null>(null);

  useEffect(() => {
    // Closes the document when the file changes and when the tool unmounts.
    return () => {
      const open = openRef.current;
      openRef.current = null;
      open?.doc.then((doc) => doc.loadingTask.destroy()).catch(() => {});
    };
  }, [source]);

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    (async () => {
      try {
        const [{ loadPdfjsDocument }, { rasterSize, releaseCanvas, renderPageExactly }] =
          await Promise.all([import("@/lib/tools/pdf-engine"), import("@/lib/tools/pdf-redact")]);
        if (controller.signal.aborted) return;
        if (openRef.current?.source !== source) {
          openRef.current = { source, doc: source.arrayBuffer().then(loadPdfjsDocument) };
        }
        const doc = await openRef.current.doc;
        if (controller.signal.aborted) return;
        const pdfPage = await doc.getPage(Math.min(page, doc.numPages));
        const { width, height } = pdfPage.getViewport({ scale: 1 });
        const dpi = (PREVIEW_LONGEST_PX / Math.max(width, height)) * 72;
        const canvas = await renderPageExactly(
          pdfPage,
          rasterSize(width, height, dpi),
          controller.signal,
        );
        const url = canvas.toDataURL("image/jpeg", 0.9);
        releaseCanvas(canvas);
        setShown({ source, view: { url, width, height, page, pageCount: doc.numPages } });
        setFailure(null);
      } catch (e) {
        if (controller.signal.aborted || isAbortError(e)) return;
        const message = e instanceof Error ? e.message : "This page could not be shown.";
        setFailure({ source, page, message });
      }
    })();
    return () => controller.abort();
  }, [source, page]);

  return {
    view: shown && shown.source === source && shown.view.page === page ? shown.view : null,
    error: failure && failure.source === source && failure.page === page ? failure.message : null,
  };
}
