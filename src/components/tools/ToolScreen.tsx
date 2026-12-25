"use client";

import type { ReactNode } from "react";
import { DownloadButton } from "@/components/tools/DownloadButton";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { ToolActions, ToolAside, ToolAsideSection, ToolOutput, ToolResetLink } from "@/components/tools/ToolAside";
import { CanvasHeader, StatStrip, type StatCell } from "@/components/tools/ToolCanvas";
import { ToolProgress } from "@/components/tools/ToolControls";
import { WarningMessage } from "@/components/tools/WarningMessage";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import type { ProcessedResult, ProcessorStatus } from "@/hooks/useFileProcessor";

export const FIELD_CLASS =
  "w-full min-w-0 rounded-md border border-border bg-bg-elevated px-2.5 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45";

export function ToolHint({ children }: { children: ReactNode }) {
  return <span className="font-body text-[12px] leading-[1.5] text-text-muted">{children}</span>;
}

/** A smaller button beside a setting. The tool's own button is `ToolActions`. */
export function ToolButton({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="min-h-9 flex-1 cursor-pointer rounded-md border border-border bg-bg-elevated px-3 font-body text-[13px] text-text-primary hover:border-neutral-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45"
    >
      {children}
    </button>
  );
}

/** A labelled number box, for the settings a slider is too coarse for. */
export function ToolNumber({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="font-body text-[13px] leading-[1.2] text-neutral-300">{label}</span>
      <input
        // Uncontrolled while typing, so the box can be emptied to type a new
        // number. A change from elsewhere arrives as a new key.
        key={value}
        type="number"
        inputMode="decimal"
        defaultValue={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onBlur={(e) => {
          const typed = e.target.valueAsNumber;
          const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, typed));
          if (Number.isFinite(typed) && next !== value) onChange(next);
          else e.target.value = String(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className={FIELD_CLASS}
      />
    </label>
  );
}

interface ToolScreenProps {
  title: string;
  meta?: string;
  trailing?: string;
  /** What is being worked on, then the result. */
  stage: ReactNode;
  stats: StatCell[];
  status: ProcessorStatus;
  result: ProcessedResult | null;
  error: string | null;
  progress: number;
  /** The button, and what the bar says while it runs: "Crop", "CROPPING". */
  action: string;
  phase: string;
  onRun: () => void;
  onCancel: () => void;
  onReset: () => void;
  /** Something is still missing, so the button cannot run yet. */
  blocked?: boolean;
  /** Said before a run, about this file. */
  notices?: readonly (string | null | undefined | false)[];
  /** OUTPUT rows beside the sizes. */
  output?: readonly [string, string][];
  children: ReactNode;
}

/**
 * The page of a tool that takes a file, has a few settings and makes one
 * download: the work on the left, the controls and the button on the right.
 */
export function ToolScreen({
  title,
  meta,
  trailing,
  stage,
  stats,
  status,
  result,
  error,
  progress,
  action,
  phase,
  onRun,
  onCancel,
  onReset,
  blocked,
  notices = [],
  output,
  children,
}: ToolScreenProps) {
  const busy = status === "processing";
  return (
    <>
      <div className={CANVAS_COLUMN}>
        <CanvasHeader file={title} meta={meta} trailing={trailing} />
        {stage}
        <StatStrip stats={stats} />
        {notices.map((n) => n && <WarningMessage key={n} message={n} />)}
        {result?.warnings?.map((w) => <WarningMessage key={w} message={w} />)}
        {error && <ErrorMessage message={error} />}
      </div>
      <ToolAside
        footer={
          <>
            {busy && (
              <ToolProgress phase={phase} percent={progress > 0 ? progress : null} label={phase} />
            )}
            {result ? (
              <DownloadButton
                blob={result.blob}
                fileName={result.fileName}
                className="w-full justify-center"
              />
            ) : busy ? (
              <ToolActions primaryLabel="Cancel" onPrimary={onCancel} />
            ) : (
              <ToolActions primaryLabel={action} onPrimary={onRun} primaryDisabled={blocked} />
            )}
            {!busy && <ToolResetLink onClick={onReset} label="Start over" />}
          </>
        }
      >
        {children}
        {output && (
          <ToolAsideSection label="OUTPUT">
            <ToolOutput rows={output} />
          </ToolAsideSection>
        )}
      </ToolAside>
    </>
  );
}
