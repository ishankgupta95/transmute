"use client";

import { useCallback, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { jsonToCsv } from "@/lib/tools/json-to-csv";
import { CutNote, cutPreview, ResultActions, useOpenTextFile } from "@/components/tools/OpenTextFile";
import { ToolProgress } from "@/components/tools/ToolControls";
import { useTextJob } from "@/hooks/useTextJob";
import { triggerDownload } from "@/lib/utils/download";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolOutput,
  ToolResetLink,
} from "@/components/tools/ToolAside";
import {
  lineCount,
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { cn } from "@/lib/utils/cn";

/**
 * Focus ring for the keyboard-focusable text panes below. It cannot live in
 * `TEXT_PANE_BODY` today, and it needs `outline-solid` of its own:
 * `TEXT_PANE_BODY` ends in `focus:outline-none`, which sets
 * `--tw-outline-style: none`, and a bare `focus-visible:outline-2` resolves
 * its style from that same variable — so the ring would compile to nothing.
 */
const PANE_FOCUS =
  "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent";

export function JsonToCsvUI() {
  const [input, setInput] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [name, setName] = useState("data");

  const job = useTextJob("jsonToCsv", jsonToCsv, submitted, null);
  const output = job.value?.csv ?? "";
  const preview = cutPreview(output);
  const outputName = `${name}.csv`;

  const open = useOpenTextFile(
    (text, fileName) => {
      setInput(text);
      setSubmitted(text);
      setName(fileName.replace(/\.[^.]+$/, ""));
    },
    { accept: ".json,.txt,application/json" },
  );
  const error = open.error || job.error || job.value?.error;

  const handleDownload = useCallback(() => {
    const blob = new Blob([output], { type: "text/csv" });
    triggerDownload(blob, outputName);
  }, [output, outputName]);

  return (
    <>
      {/* ── Canvas: the doc's two-up IN / OUT panes ────────── */}
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={output ? 2 : 1}>
          <TextPane
            label="Input JSON Array"
            lines={lineCount(input)}
            size={formatFileSize(new Blob([input]).size)}
            action={open.button}
          >
            <textarea
              value={input}
              {...open.dropProps}
              onChange={(e) => setInput(e.target.value)}
              placeholder='[{"name": "Alice", "age": 30}, {"name": "Bob", "age": 25}]'
              aria-label="Input JSON array"
              className={TEXT_PANE_BODY}
            />
          </TextPane>

          {output && (
            <TextPane
              tone="out"
              label="CSV Output"
              lines={lineCount(output)}
              size={formatFileSize(new Blob([output]).size)}
              action={<ResultActions text={output} fileName={outputName} type="text/csv" />}
            >
              <pre
                tabIndex={0}
                role="region"
                className={cn(TEXT_PANE_BODY, PANE_FOCUS)}
                aria-label="CSV output"
              >
                {preview}
              </pre>
            </TextPane>
          )}
        </TextPanes>

        <CutNote shown={preview.length} total={output.length} />
        {error && <ErrorMessage message={error} />}
      </div>

      {/* ── Controls: the doc's right-hand rail / bottom sheet ── */}
      <ToolAside
        footer={
          <>
            {job.working && <ToolProgress phase="CONVERTING" percent={null} label="Converting" />}
            <ToolActions
              primaryLabel="Convert to CSV"
              onPrimary={() => setSubmitted(input)}
              primaryDisabled={!input.trim() || job.working}
            />
            {output && <ToolResetLink onClick={handleDownload} label={`SAVE ${outputName}`} />}
          </>
        }
      >
        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              ["Rows", output ? String(job.value?.rows) : "—"],
              ["Columns", output ? String(job.value?.cols) : "—"],
            ]}
          />
          <span className="font-body text-[10.5px] leading-[1.5] text-text-muted">
            Nested objects flatten to dot-notation columns; arrays are kept as JSON in the cell.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
