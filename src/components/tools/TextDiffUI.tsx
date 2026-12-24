"use client";

import { useCallback, useMemo, useState } from "react";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolChoice,
  ToolOutput,
} from "@/components/tools/ToolAside";
import {
  CanvasFootnote,
  lineCount,
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { cn } from "@/lib/utils/cn";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { useOpenTextFile } from "@/components/tools/OpenTextFile";
import { ToolProgress } from "@/components/tools/ToolControls";
import { useTextJob } from "@/hooks/useTextJob";
import { diffTexts, type DiffMode, type DiffPart } from "@/lib/tools/text-diff";

/**
 * Focus ring for the keyboard-focusable text panes below. It cannot live in
 * `TEXT_PANE_BODY` today, and it needs `outline-solid` of its own:
 * `TEXT_PANE_BODY` ends in `focus:outline-none`, which sets
 * `--tw-outline-style: none`, and a bare `focus-visible:outline-2` resolves
 * its style from that same variable — so the ring would compile to nothing.
 */
const PANE_FOCUS =
  "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent";

const TEXT_ACCEPT = ".txt,.md,.csv,.json,.yaml,.yml,.log,text/*";
const DIFF_INLINE_LIMIT = 10_000;
/** Each piece is its own element, and tens of thousands of them stall the page. */
const MAX_DRAWN_PARTS = 5_000;
const NO_DIFF: DiffPart[] = [];

export function TextDiffUI() {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [mode, setMode] = useState<DiffMode>("words");

  // A diff costs far more than its length, so it leaves the page sooner.
  const options = useMemo(() => ({ right, mode }), [right, mode]);
  const { value, working, error } = useTextJob(
    "diffTexts",
    diffTexts,
    left,
    options,
    right.length > DIFF_INLINE_LIMIT ? -1 : DIFF_INLINE_LIMIT,
  );
  const diff = value ?? NO_DIFF;
  const openLeft = useOpenTextFile(setLeft, { accept: TEXT_ACCEPT });
  const openRight = useOpenTextFile(setRight, { accept: TEXT_ACCEPT });
  const problem = openLeft.error || openRight.error || error;

  const handleSwap = useCallback(() => {
    setLeft(right);
    setRight(left);
  }, [left, right]);

  const added = diff.filter((p) => p.added).length;
  const removed = diff.filter((p) => p.removed).length;

  return (
    <>
      {/* ── Canvas: what you look at ─────────────────────────── */}
      <div className={CANVAS_COLUMN}>
        <TextPanes>
          <TextPane
            label="Original"
            lines={lineCount(left)}
            size={formatFileSize(new Blob([left]).size)}
            action={openLeft.button}
          >
            <textarea
              {...openLeft.dropProps}
              value={left}
              onChange={(e) => setLeft(e.target.value)}
              placeholder="Paste original text..."
              aria-label="Original text"
              className={TEXT_PANE_BODY}
            />
          </TextPane>
          <TextPane
            label="Modified"
            lines={lineCount(right)}
            size={formatFileSize(new Blob([right]).size)}
            action={openRight.button}
          >
            <textarea
              {...openRight.dropProps}
              value={right}
              onChange={(e) => setRight(e.target.value)}
              placeholder="Paste modified text..."
              aria-label="Modified text"
              className={TEXT_PANE_BODY}
            />
          </TextPane>
        </TextPanes>

        {problem && <ErrorMessage message={problem} />}

        {diff.length > 0 && (left || right) && (
          <TextPanes columns={1}>
            {/* `added + removed` counts diff PARTS, not lines — under a
                header that says "N LINES" that was a third, unrelated
                number. Count the rendered text instead. */}
            <TextPane
              tone="out"
              label="Diff"
              lines={lineCount(diff.map((p) => p.value).join(""))}
              size={formatFileSize(new Blob([diff.map((p) => p.value).join("")]).size)}
            >
              <div
                tabIndex={0}
                role="region"
                aria-label="Diff output"
                className={cn(TEXT_PANE_BODY, PANE_FOCUS)}
              >
                {diff.slice(0, MAX_DRAWN_PARTS).map((part, i) => (
                  <span
                    key={i}
                    className={
                      part.added
                        ? "bg-success/20 text-success"
                        : part.removed
                          ? "bg-error/20 text-error line-through"
                          : "text-neutral-300"
                    }
                  >
                    {part.value}
                  </span>
                ))}
              </div>
            </TextPane>
          </TextPanes>
        )}
        {diff.length > MAX_DRAWN_PARTS && (
          <CanvasFootnote>
            SHOWING THE FIRST {MAX_DRAWN_PARTS.toLocaleString()} OF {diff.length.toLocaleString()}{" "}
            PIECES
          </CanvasFootnote>
        )}
      </div>

      {/* ── Controls: the doc's right-hand rail / bottom sheet ── */}
      <ToolAside
        footer={
          <>
            {working && <ToolProgress phase="COMPARING" percent={null} label="Comparing" />}
            <ToolActions
              primaryLabel="Swap"
              onPrimary={handleSwap}
              primaryDisabled={!left && !right}
            />
          </>
        }
      >
        <ToolAsideSection label="GRANULARITY">
          <ToolChoice
            label="Diff granularity"
            fill
            value={mode}
            onChange={setMode}
            options={[
              { value: "words" as const, label: "By word" },
              { value: "lines" as const, label: "By line" },
            ]}
          />
          <span className="font-body text-[10.5px] leading-[1.5] text-text-muted">
            {mode === "words"
              ? "Word by word — best for prose."
              : "Line by line — best for code and config."}
          </span>
        </ToolAsideSection>

        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              // `added`/`removed` are counts of diff parts — contiguous runs
              // of changed text — not lines and not words. Say so.
              ["Added runs", left || right ? String(added) : "—"],
              ["Removed runs", left || right ? String(removed) : "—"],
            ]}
          />
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
