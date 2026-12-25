"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLatestRun } from "@/hooks/useLatestRun";
import type { loadPdfjsDocument } from "@/lib/tools/pdf-engine";

export type OpenPdf = Awaited<ReturnType<typeof loadPdfjsDocument>>;

/** One chosen PDF, open for drawing. It is let go when another takes its place. */
export function usePdfFile() {
  const [file, setFile] = useState<File | null>(null);
  const [doc, setDoc] = useState<OpenPdf | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const held = useRef<OpenPdf | null>(null);
  const latest = useLatestRun();

  const letGo = useCallback(() => {
    void held.current?.loadingTask.destroy();
    held.current = null;
    setDoc(null);
  }, []);

  const open = useCallback(
    async (chosen: File) => {
      const isCurrent = latest.start();
      letGo();
      setFile(chosen);
      setProblem(null);
      try {
        const { loadPdfjsDocument: load } = await import("@/lib/tools/pdf-engine");
        const opened = await load(await chosen.arrayBuffer());
        if (!isCurrent()) {
          void opened.loadingTask.destroy();
          return;
        }
        held.current = opened;
        setDoc(opened);
      } catch (err) {
        if (isCurrent()) setProblem(err instanceof Error ? err.message : "This PDF could not be read.");
      }
    },
    [latest, letGo],
  );

  const close = useCallback(() => {
    latest.cancel();
    letGo();
    setFile(null);
    setProblem(null);
  }, [latest, letGo]);

  useEffect(
    () => () => {
      void held.current?.loadingTask.destroy();
      held.current = null;
    },
    [],
  );

  return { file, doc, problem, open, close };
}
