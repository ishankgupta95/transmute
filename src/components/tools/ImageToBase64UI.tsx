"use client";

import { useCallback, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { useImageDimensions } from "@/hooks/useImageDimensions";
import { imageMeta } from "@/lib/utils/canvas-meta";
import { formatFileSize } from "@/lib/utils/file-helpers";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolChoice,
  ToolOutput,
} from "@/components/tools/ToolAside";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import {
  CanvasFootnote,
  CanvasHeader,
  CodeBlock,
  lineCount,
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { useCopied } from "@/hooks/useCopied";
import { useLatestRun } from "@/hooks/useLatestRun";

interface ImageToBase64UIProps {
  acceptFormats: string;
}

/** A text box lays out every character it holds, and a photo is millions. */
const SHOWN_CHARS = 200_000;

export function ImageToBase64UI({ acceptFormats }: ImageToBase64UIProps) {
  const latest = useLatestRun();
  const [file, setFile] = useState<File | null>(null);
  const [base64, setBase64] = useState<string>("");
  const [dataUri, setDataUri] = useState<string>("");
  const { copied, copy, clear: clearCopied } = useCopied();
  const [outputMode, setOutputMode] = useState<"datauri" | "raw">("datauri");
  // The doc's image readout is dimensions AND size, not the size alone.
  const sourceDims = useImageDimensions(file);

  const handleFiles = useCallback((files: File[]) => {
    const f = files[0];
    if (!f) return;
    setFile(f);
    clearCopied();

    const reader = new FileReader();
    const isCurrent = latest.start();
    reader.onload = () => {
      if (!isCurrent()) return;
      const result = reader.result as string;
      setDataUri(result);
      // Extract raw base64 (strip data:...;base64, prefix)
      const raw = result.split(",")[1] ?? "";
      setBase64(raw);
    };
    reader.readAsDataURL(f);
  }, [clearCopied, latest]);

  const handleCopy = useCallback(() => {
    const text = outputMode === "datauri" ? dataUri : base64;
    void copy(text);
  }, [copy, outputMode, dataUri, base64]);

  const handleReset = useCallback(() => {
    latest.cancel();
    setFile(null);
    setBase64("");
    setDataUri("");
    clearCopied();
  }, [clearCopied, latest]);

  const output = outputMode === "datauri" ? dataUri : base64;

  if (!file) {
    return <DropZone accept={acceptFormats} onFiles={handleFiles} />;
  }

  const growth = file.size > 0 ? Math.round((output.length / file.size - 1) * 100) : 0;

  return (
    <>
      {/* ── Canvas: what you look at ─────────────────────────── */}
      <div className={CANVAS_COLUMN}>
        <CanvasHeader
          file={file.name}
          meta={imageMeta(sourceDims, formatFileSize(file.size))}
          trailing={outputMode === "datauri" ? "DATA URI" : "BASE64"}
        />

        <TextPanes columns={1}>
          <TextPane
            tone="out"
            label={outputMode === "datauri" ? "Data URI" : "Raw Base64"}
            lines={lineCount(output)}
            action={
              <button
                onClick={handleCopy}
                className="min-h-6 cursor-pointer text-accent transition-colors hover:text-accent-hover"
              >
                {copied ? "Copied!" : "Copy"}
              </button>
            }
          >
            <textarea
              readOnly
              value={output.slice(0, SHOWN_CHARS)}
              aria-label={outputMode === "datauri" ? "Data URI output" : "Raw Base64 output"}
              className={TEXT_PANE_BODY}
            />
          </TextPane>
        </TextPanes>

        {output.length > SHOWN_CHARS && (
          <CanvasFootnote>
            Showing the first {SHOWN_CHARS.toLocaleString()} of {output.length.toLocaleString()}{" "}
            characters — copy carries all of it
          </CanvasFootnote>
        )}

        {outputMode === "datauri" && dataUri && (
          <CodeBlock label="Usage in HTML">
            {`<img src="${dataUri.slice(0, 60)}…" />`}
          </CodeBlock>
        )}
      </div>

      {/* ── Controls: the doc's right-hand rail / bottom sheet ── */}
      <ToolAside
        footer={
          <ToolActions
            primaryLabel={copied ? "Copied to clipboard" : "Copy to Clipboard"}
            onPrimary={handleCopy}
            primaryDisabled={!output}
            onReset={handleReset}
            resetLabel="Start over"
          />
        }
      >
        <ToolControlGroup>
          <ToolControl label="FORMAT">
            <ToolChoice
              label="Output format"
              fill
              value={outputMode}
              onChange={setOutputMode}
              options={[
                { value: "datauri" as const, label: "Data URI" },
                { value: "raw" as const, label: "Raw Base64" },
              ]}
            />
            <span className="font-body text-[12px] leading-[1.5] text-text-muted">
              {outputMode === "datauri"
                ? "Carries the MIME type, so it drops straight into src or url()."
                : "Payload only — for JSON bodies and APIs that add their own prefix."}
            </span>
          </ToolControl>
        </ToolControlGroup>

        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              ["File", formatFileSize(file.size)],
              ["Encoded", output ? formatFileSize(output.length) : "—"],
              ["Overhead", output ? `+${growth}%` : "—"],
            ]}
          />
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
