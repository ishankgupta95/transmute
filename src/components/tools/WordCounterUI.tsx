"use client";

import { useCallback, useMemo, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { useOpenTextFile } from "@/components/tools/OpenTextFile";
import { countText } from "@/lib/tools/word-count";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
} from "@/components/tools/ToolAside";
import {
  CanvasFootnote,
  lineCount,
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import { cn } from "@/lib/utils/cn";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { useCopied } from "@/hooks/useCopied";
import { formatFileSize } from "@/lib/utils/file-helpers";

export function WordCounterUI() {
  const [input, setInput] = useState("");
  const { copied, copy } = useCopied();
  const open = useOpenTextFile(setInput, { accept: ".txt,.md,.csv,.log,text/*" });
  const stats = useMemo(() => countText(input), [input]);

  const handleCopy = useCallback(() => {
    void copy(input);
  }, [copy, input]);

  return (
    <>
      {/* ── Canvas: the text itself is the whole canvas here ─── */}
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={1}>
          <TextPane
            label="Enter or paste your text"
            lines={lineCount(input)}
            size={formatFileSize(new Blob([input]).size)}
            action={open.button}
          >
            <textarea
              value={input}
              {...open.dropProps}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Start typing or paste your text here..."
              aria-label="Text to count"
              className={cn(TEXT_PANE_BODY, "font-body text-[13px] leading-[1.7]")}
            />
          </TextPane>
        </TextPanes>

        {open.error && <ErrorMessage message={open.error} />}
        <CanvasFootnote>COUNTED IN THIS TAB · NOTHING UPLOADED</CanvasFootnote>
      </div>

      {/* ── Controls: this tool has no settings, so the rail is
             the live readout plus the one action worth having. ─ */}
      <ToolAside
        footer={
          <ToolActions
            primaryLabel={copied ? "Copied to clipboard" : "Copy text"}
            onPrimary={handleCopy}
            primaryDisabled={!input}
            onReset={() => setInput("")}
            resetLabel="CLEAR"
          />
        }
      >
        <ToolAsideSection label="COUNTS">
          {/* Bigger than `ToolOutput` on purpose — these numbers are the product. */}
          <div className="flex flex-col gap-1.5">
            {[
              { label: "Characters", value: stats.characters },
              { label: "Characters (no spaces)", value: stats.charactersNoSpaces },
              { label: "Words", value: stats.words },
              { label: "Sentences", value: stats.sentences },
              { label: "Paragraphs", value: stats.paragraphs },
              { label: "Reading Time", value: stats.readingTime },
            ].map((stat) => (
              <div
                key={stat.label}
                className="flex items-baseline justify-between gap-3 rounded-md border border-border bg-bg-secondary px-3 py-2.5"
              >
                <p className="font-body text-[11.5px] leading-none text-text-muted">
                  {stat.label}
                </p>
                <p className="text-2xl font-medium text-text-primary font-mono leading-none">
                  {stat.value.toLocaleString()}
                </p>
              </div>
            ))}
          </div>
          <span className="font-body text-[10.5px] leading-[1.5] text-text-muted">
            Reading time assumes 225 words per minute.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
