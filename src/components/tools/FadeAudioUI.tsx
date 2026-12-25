"use client";

import { useCallback, useMemo, useState } from "react";
import { AUDIO_ACCEPT, AudioFormatControls, AudioStage } from "@/components/tools/AudioStage";
import { DropZone } from "@/components/tools/DropZone";
import { ToolSlider } from "@/components/tools/ToolAside";
import { ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolScreen } from "@/components/tools/ToolScreen";
import { toolLimits } from "@/data/tool-limits";
import { useAudioFile } from "@/hooks/useAudioFile";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { DEFAULT_MP3_BITRATE, type AudioOutputFormat } from "@/lib/tools/audio-format";
import { fadeGain } from "@/lib/tools/audio-fade";
import type { FadeOptions } from "@/lib/tools/audio-shape";
import { audioMeta } from "@/lib/utils/canvas-meta";
import { formatClock, formatFileSize } from "@/lib/utils/file-helpers";

export function FadeAudioUI() {
  const { file, wave, shape, url, open, close } = useAudioFile();
  const [fadeIn, setFadeIn] = useState(2);
  const [fadeOut, setFadeOut] = useState(3);
  const [format, setFormat] = useState<AudioOutputFormat>("mp3");
  const [bitrate, setBitrate] = useState(DEFAULT_MP3_BITRATE);

  const processFn = useCallback(async (f: File, options: FadeOptions, ctx: FileProcessorContext) => {
    const { fadeAudio } = await import("@/lib/tools/audio-shape");
    return fadeAudio(f, options, ctx);
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);
  const resultUrl = useObjectUrl(result?.blob ?? null);

  // The same curve the samples get, on the bars.
  const peaks = useMemo(
    () =>
      shape?.peaks.map(
        (p, i, all) =>
          p * fadeGain(((i + 0.5) / all.length) * shape.duration, shape.duration, fadeIn, fadeOut),
      ),
    [shape, fadeIn, fadeOut],
  );

  const start = useCallback(
    (f: File | null) => {
      reset();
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
    return (
      <DropZone
        accept={AUDIO_ACCEPT}
        practicalLimitNote={toolLimits["fade-audio"].practicalLimitNote}
        onFiles={([f]) => f && start(f)}
        label="Drop an audio file to fade in or out"
      />
    );
  }

  const busy = status === "processing";
  const longest = Math.max(1, Math.min(30, Math.floor(shape?.duration ?? 30)));

  return (
    <ToolScreen
      title={file.name}
      meta={audioMeta(shape, shape ? formatClock(shape.duration) : null, formatFileSize(file.size))}
      trailing={format.toUpperCase()}
      stage={<AudioStage wave={wave} peaks={peaks} url={resultUrl ?? url} />}
      stats={[
        { label: "FADE IN", value: `${fadeIn} s` },
        { label: "FADE OUT", value: `${fadeOut} s` },
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
      ]}
      status={status}
      result={result}
      error={error}
      progress={progress}
      action="Add fades"
      phase="FADING"
      blocked={fadeIn === 0 && fadeOut === 0}
      notices={[fadeIn === 0 && fadeOut === 0 && "Nothing would change yet. Set a fade at the start or the end."]}
      onRun={() => process(file, { fadeIn, fadeOut, format, bitrate })}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolSlider
          label="Fade in"
          display={`${fadeIn} s`}
          hint="From silence to full volume at the start."
          min={0}
          max={longest}
          step={0.5}
          value={Math.min(fadeIn, longest)}
          onChange={change(setFadeIn)}
          disabled={busy}
        />
        <ToolSlider
          label="Fade out"
          display={`${fadeOut} s`}
          hint="From full volume to silence at the end."
          min={0}
          max={longest}
          step={0.5}
          value={Math.min(fadeOut, longest)}
          onChange={change(setFadeOut)}
          disabled={busy}
        />
        <AudioFormatControls
          format={format}
          onFormat={change(setFormat)}
          bitrate={bitrate}
          onBitrate={change(setBitrate)}
          disabled={busy}
        />
      </ToolControlGroup>
    </ToolScreen>
  );
}
