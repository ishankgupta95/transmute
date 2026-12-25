"use client";

import { useCallback, useState } from "react";
import { useLatestRun } from "@/hooks/useLatestRun";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { computeWaveform } from "@/lib/tools/media-preview";

const BARS = 90;

export interface AudioShape {
  peaks: number[];
  duration: number;
  sampleRate: number;
  channels: number;
}

/** One chosen recording and the shape of its sound. */
export function useAudioFile() {
  const [file, setFile] = useState<File | null>(null);
  /** null while it is being read, "failed" when only the picture is missing. */
  const [wave, setWave] = useState<AudioShape | "failed" | null>(null);
  const url = useObjectUrl(file);
  const latest = useLatestRun();

  const open = useCallback(
    async (chosen: File) => {
      const isCurrent = latest.start();
      setFile(chosen);
      setWave(null);
      try {
        const shape = await computeWaveform(chosen, BARS);
        if (isCurrent()) setWave(shape);
      } catch {
        if (isCurrent()) setWave("failed");
      }
    },
    [latest],
  );

  const close = useCallback(() => {
    latest.cancel();
    setFile(null);
    setWave(null);
  }, [latest]);

  return { file, wave, shape: wave === "failed" ? null : wave, url, open, close };
}
