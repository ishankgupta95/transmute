"use client";

import { useRef, useState, type ComponentProps, type DragEvent } from "react";
import { CanvasFootnote } from "@/components/tools/ToolCanvas";
import { useCopied } from "@/hooks/useCopied";
import { triggerDownload } from "@/lib/utils/download";
import { readUtf8Text, TEXT_READ_MESSAGE } from "@/lib/tools/line-tools";

const PANE_ACTION =
  "min-h-6 cursor-pointer text-accent transition-colors hover:text-accent-hover";

/** Drawn in a pane; copy and download always carry the whole text. */
export const PANE_PREVIEW_LIMIT = 40_000;

/** Cut at a line break, so a preview never stops mid-token. */
export function cutPreview(text: string): string {
  if (text.length <= PANE_PREVIEW_LIMIT) return text;
  const slice = text.slice(0, PANE_PREVIEW_LIMIT);
  const br = slice.lastIndexOf("\n");
  return br > 0 ? slice.slice(0, br + 1) : slice;
}

/**
 * Fill a text box from a file: a button for the pane's header, and a drop
 * handler for the box itself. A browser left alone opens a dropped file in
 * place of the page.
 */
export function useOpenTextFile(
  onText: (text: string, name: string) => void,
  { accept, label = "Open a file" }: { accept: string; label?: string },
) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const [error, setError] = useState("");

  const open = async (file: File | undefined) => {
    if (!file) return;
    const token = ++latest.current;
    setError("");
    try {
      const read = readUtf8Text(new Uint8Array(await file.arrayBuffer()));
      if (latest.current !== token) return;
      if ("failure" in read) setError(TEXT_READ_MESSAGE[read.failure]);
      else onText(read.text.replace(/^\uFEFF/, ""), file.name);
    } catch {
      if (latest.current === token) setError("This file could not be read from disk.");
    }
  };

  const button = (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className={PANE_ACTION}
      >
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={label}
        className="hidden"
        onChange={(e) => {
          void open(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </>
  );

  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (e.dataTransfer.types.includes("Files")) e.preventDefault();
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      void open(e.dataTransfer.files[0]);
    },
  };

  return { button, dropProps, error };
}

/** Past this many characters a browser spends most of a second laying the box out. */
const EDITABLE_LIMIT = 300_000;

/**
 * A text box that stays quick with a large file in it. Beyond the limit it shows
 * the start of the text, read-only; the tool still works on the whole of it.
 */
export function TextInput({
  value,
  onValue,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "onChange" | "readOnly"> & {
  value: string;
  onValue: (value: string) => void;
}) {
  if (value.length <= EDITABLE_LIMIT) {
    return <textarea {...props} value={value} onChange={(e) => onValue(e.target.value)} />;
  }
  return (
    <>
      <textarea {...props} value={cutPreview(value)} readOnly />
      <p className="m-0 flex items-baseline justify-between gap-3 border-t border-border px-3.5 py-2.5 font-body text-[12.5px] leading-[1.5] text-text-muted">
        <span>
          Too long to edit here, so this is only the start. All {value.length.toLocaleString()}{" "}
          characters are used.
        </span>
        <button type="button" onClick={() => onValue("")} className={PANE_ACTION}>
          Clear
        </button>
      </p>
    </>
  );
}

/** Copy and Download, for the header of a result pane. */
export function ResultActions({
  text,
  fileName,
  type,
}: {
  text: string;
  fileName: string;
  /** MIME type of the saved file. */
  type: string;
}) {
  const { copied, copy } = useCopied();
  return (
    <>
      <button type="button" onClick={() => void copy(text)} className={PANE_ACTION}>
        {copied ? "Copied!" : "Copy"}
      </button>
      <button
        type="button"
        onClick={() => triggerDownload(new Blob([text], { type }), fileName)}
        className={PANE_ACTION}
      >
        Download
      </button>
    </>
  );
}

/** The note under the panes when a result is too long to draw whole. */
export function CutNote({ shown, total }: { shown: number; total: number }) {
  if (shown >= total) return null;
  return (
    <CanvasFootnote>
      Showing the first {shown.toLocaleString()} of {total.toLocaleString()} characters — copy and
      download carry all of it
    </CanvasFootnote>
  );
}
