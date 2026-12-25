"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AUDIO_ACCEPT, AudioFormatControls, AudioStage } from "@/components/tools/AudioStage";
import { DropZone } from "@/components/tools/DropZone";
import { ToolChoice, ToolSlider } from "@/components/tools/ToolAside";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { toolLimits } from "@/data/tool-limits";
import { useAudioFile } from "@/hooks/useAudioFile";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { DEFAULT_MP3_BITRATE, type AudioOutputFormat } from "@/lib/tools/audio-format";
import type { AudioSpeedOptions } from "@/lib/tools/audio-shape";
import { audioMeta } from "@/lib/utils/canvas-meta";
import { formatClock, formatFileSize } from "@/lib/utils/file-helpers";

export function AudioSpeedUI() {
  const { file, wave, shape, url, open, close } = useAudioFile();
  const [speed, setSpeed] = useState(1.25);
  const [semitones, setSemitones] = useState(0);
  const [pitch, setPitch] = useState<"apart" | "follows">("apart");
  const [format, setFormat] = useState<AudioOutputFormat>("mp3");
  const [bitrate, setBitrate] = useState(DEFAULT_MP3_BITRATE);
  const playerRef = useRef<HTMLAudioElement>(null);

  const processFn = useCallback(async (f: File, options: AudioSpeedOptions, ctx: FileProcessorContext) => {
    const { changeAudioSpeed } = await import("@/lib/tools/audio-shape");
    return changeAudioSpeed(f, options, ctx);
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);
  const resultUrl = useObjectUrl(result?.blob ?? null);

  // The player can change speed by itself, so the source already sounds right.
  // It cannot shift pitch alone; that is heard in the result.
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    player.playbackRate = result ? 1 : speed;
    player.defaultPlaybackRate = player.playbackRate;
    player.preservesPitch = pitch === "apart";
  }, [speed, pitch, result, resultUrl, url]);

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
        practicalLimitNote={toolLimits["audio-speed-changer"].practicalLimitNote}
        onFiles={([f]) => f && start(f)}
        label="Drop an audio file to change its speed or pitch"
      />
    );
  }

  const busy = status === "processing";
  const shift = pitch === "follows" ? 12 * Math.log2(speed) : semitones;
  const shiftLabel = Math.abs(shift) < 0.05 ? "0" : `${shift > 0 ? "+" : "−"}${Math.abs(shift).toFixed(pitch === "follows" ? 1 : 0)}`;

  return (
    <ToolScreen
      title={file.name}
      meta={audioMeta(shape, shape ? formatClock(shape.duration) : null, formatFileSize(file.size))}
      trailing={`${speed}×`}
      stage={
        <AudioStage wave={wave} url={null}>
          <audio ref={playerRef} src={resultUrl ?? url ?? undefined} controls className="h-10 w-full shrink-0" />
        </AudioStage>
      }
      stats={[
        { label: "WAS", value: shape ? formatClock(shape.duration) : "—", tone: "neutral" },
        { label: "WILL BE", value: shape ? formatClock(shape.duration / speed) : "—" },
        { label: "PITCH", value: `${shiftLabel} semitones`, tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
      ]}
      status={status}
      result={result}
      error={error}
      progress={progress}
      action="Change speed"
      phase="CHANGING SPEED"
      blocked={speed === 1 && Math.abs(shift) < 0.05}
      notices={[speed === 1 && Math.abs(shift) < 0.05 && "Nothing would change yet. Move the speed or the pitch."]}
      onRun={() => process(file, { speed, semitones, pitchFollows: pitch === "follows", format, bitrate })}
      onCancel={cancel}
      onReset={() => start(null)}
    >
      <ToolControlGroup>
        <ToolSlider
          label="Speed"
          display={`${speed}×`}
          hint="Play the recording to hear it at this speed before you save it."
          min={0.25}
          max={4}
          step={0.05}
          value={speed}
          onChange={change((v: number) => setSpeed(Math.round(v * 100) / 100))}
          disabled={busy}
        />
        <ToolControl label="PITCH">
          <ToolChoice
            label="Pitch"
            fill
            value={pitch}
            onChange={change(setPitch)}
            disabled={busy}
            options={[
              { value: "apart", label: "Set by hand" },
              { value: "follows", label: "Follows speed" },
            ]}
          />
          {pitch === "apart" ? (
            <ToolSlider
              label="Pitch shift"
              display={`${shiftLabel} semitones`}
              hint="Twelve semitones is one octave. Set the speed to 1× to change only the pitch, which you hear in the result."
              min={-12}
              max={12}
              step={1}
              value={semitones}
              onChange={change(setSemitones)}
              disabled={busy}
            />
          ) : (
            <ToolHint>Faster sounds higher and slower sounds lower, like a tape.</ToolHint>
          )}
        </ToolControl>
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
