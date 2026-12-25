"use client";

import { CanvasStage, Waveform, WaveformSkeleton } from "@/components/tools/ToolCanvas";
import { ToolChoice } from "@/components/tools/ToolAside";
import { ToolControl } from "@/components/tools/ToolControls";
import { STAGE_GROW } from "@/components/workspace/shared";
import type { AudioShape } from "@/hooks/useAudioFile";
import type { AudioOutputFormat } from "@/lib/tools/audio-format";
import { cn } from "@/lib/utils/cn";
import { formatClock } from "@/lib/utils/file-helpers";

export const AUDIO_ACCEPT = ".mp3,.wav,.ogg,.m4a,.flac,.aac,.opus,.wma";

const TIME = "absolute bottom-2 rounded-sm bg-[rgba(12,14,23,.72)] px-1.5 py-1 font-mono text-[11px] leading-none text-neutral-300";

/** The recording's shape, and a player under it. */
export function AudioStage({
  wave,
  peaks,
  url,
  children,
}: {
  wave: AudioShape | "failed" | null;
  /** The shape to draw instead of the source's. */
  peaks?: number[];
  url: string | null;
  children?: React.ReactNode;
}) {
  return (
    <>
      <CanvasStage className={cn(STAGE_GROW, "flex flex-col")}>
        <div className="absolute inset-x-0 top-1/2 h-px bg-border" aria-hidden="true" />
        {wave === "failed" ? (
          <div className="flex h-full min-h-[170px] items-center justify-center px-3.5 text-center font-mono text-[12px] text-text-muted">
            The shape can&apos;t be drawn, but the tool still works
          </div>
        ) : wave ? (
          <Waveform peaks={peaks ?? wave.peaks} startPct={0} endPct={100} />
        ) : (
          <WaveformSkeleton />
        )}
        <span className={cn(TIME, "left-2")}>0:00</span>
        <span className={cn(TIME, "right-2")}>
          {wave && wave !== "failed" ? formatClock(wave.duration) : "—"}
        </span>
      </CanvasStage>
      {children ?? (url && <audio src={url} controls className="h-10 w-full shrink-0" />)}
    </>
  );
}

const FORMATS: readonly { value: AudioOutputFormat; label: string }[] = [
  { value: "mp3", label: "MP3" },
  { value: "wav", label: "WAV" },
  { value: "flac", label: "FLAC" },
];

/** The format to save as, and the MP3 bitrate when that is the format. */
export function AudioFormatControls({
  format,
  onFormat,
  bitrate,
  onBitrate,
  disabled,
}: {
  format: AudioOutputFormat;
  onFormat: (format: AudioOutputFormat) => void;
  bitrate: number;
  onBitrate: (bitrate: number) => void;
  disabled?: boolean;
}) {
  return (
    <ToolControl label="FORMAT">
      <ToolChoice
        label="Output format"
        fill
        value={format}
        onChange={onFormat}
        disabled={disabled}
        options={FORMATS}
      />
      {format === "mp3" && (
        <ToolChoice
          label="MP3 quality in kbps"
          fill
          value={bitrate}
          onChange={onBitrate}
          disabled={disabled}
          options={[128, 192, 256, 320].map((b) => ({ value: b, label: `${b}k` }))}
        />
      )}
    </ToolControl>
  );
}
