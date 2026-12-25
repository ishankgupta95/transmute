"use client";

import { useCallback, useState } from "react";
import { useLatestRun } from "@/hooks/useLatestRun";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import type { VideoProbe } from "@/lib/workers/video-protocol";

/** One chosen video, what it is, and why it can't be opened if it can't. */
export function useVideoFile() {
  const [file, setFile] = useState<File | null>(null);
  const [probe, setProbe] = useState<VideoProbe | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const url = useObjectUrl(file);
  const latest = useLatestRun();

  const open = useCallback(
    async (chosen: File) => {
      const isCurrent = latest.start();
      setFile(chosen);
      setProbe(null);
      setProblem(null);
      try {
        const { probeVideo } = await import("@/lib/workers/video-client");
        const found = await probeVideo(chosen);
        if (isCurrent()) setProbe(found);
      } catch (err) {
        if (isCurrent()) setProblem(err instanceof Error ? err.message : "This video could not be read.");
      }
    },
    [latest],
  );

  const close = useCallback(() => {
    latest.cancel();
    setFile(null);
    setProbe(null);
    setProblem(null);
  }, [latest]);

  return { file, probe, problem, url, open, close };
}
