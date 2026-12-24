"use client";

import { useCallback, useMemo, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { WarningMessage } from "@/components/tools/WarningMessage";
import { DELIMITER_NAMES, tryCsvToJson, type CsvDelimiter } from "@/lib/tools/csv-to-json";
import { CutNote, cutPreview, ResultActions, useOpenTextFile } from "@/components/tools/OpenTextFile";
import { ToolProgress } from "@/components/tools/ToolControls";
import { useTextJob } from "@/hooks/useTextJob";
import { triggerDownload } from "@/lib/utils/download";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolChoice,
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

type Separator = CsvDelimiter | "auto";

const SEPARATOR_OPTIONS: { value: Separator; label: string }[] = [
  { value: "auto", label: "Auto" },
  ...(Object.entries(DELIMITER_NAMES) as [CsvDelimiter, string][]).map(([value, label]) => ({
    value,
    label,
  })),
];

export function CsvToJsonUI() {
  const [input, setInput] = useState("");
  const [separator, setSeparator] = useState<Separator>("auto");
  const [submitted, setSubmitted] = useState("");
  const [name, setName] = useState("data");

  const options = useMemo(() => ({ separator }), [separator]);
  const job = useTextJob("tryCsvToJson", tryCsvToJson, submitted, options);
  const result = job.value?.result ?? null;
  const output = result?.json ?? "";
  const preview = cutPreview(output);
  const outputName = `${name}.json`;

  const open = useOpenTextFile(
    (text, fileName) => {
      setInput(text);
      setSubmitted(text);
      setName(fileName.replace(/\.[^.]+$/, ""));
    },
    { accept: ".csv,.tsv,.txt,text/csv" },
  );
  const error = open.error || job.error || job.value?.error;

  const handleDownload = useCallback(() => {
    const blob = new Blob([output], { type: "application/json" });
    triggerDownload(blob, outputName);
  }, [output, outputName]);

  return (
    <>
      {/* ── Canvas: the doc's two-up IN / OUT panes ────────── */}
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={output ? 2 : 1}>
          <TextPane
            label="Input CSV"
            lines={lineCount(input)}
            size={formatFileSize(new Blob([input]).size)}
            action={open.button}
          >
            <textarea
              value={input}
              {...open.dropProps}
              onChange={(e) => setInput(e.target.value)}
              placeholder={"name,age,city\nAlice,30,NYC\nBob,25,LA"}
              aria-label="Input CSV"
              className={TEXT_PANE_BODY}
            />
          </TextPane>

          {output && (
            <TextPane
              tone="out"
              label="JSON Output"
              lines={lineCount(output)}
              size={formatFileSize(new Blob([output]).size)}
              action={<ResultActions text={output} fileName={outputName} type="application/json" />}
            >
              <pre
                tabIndex={0}
                role="region"
                className={cn(TEXT_PANE_BODY, PANE_FOCUS)}
                aria-label="JSON output"
              >
                {preview}
              </pre>
            </TextPane>
          )}
        </TextPanes>

        <CutNote shown={preview.length} total={output.length} />
        {error && <ErrorMessage message={error} />}
        {(result?.notes ?? []).map((note) => (
          <WarningMessage key={note} message={note} />
        ))}
      </div>

      {/* ── Controls: the doc's right-hand rail / bottom sheet ── */}
      <ToolAside
        footer={
          <>
            {job.working && <ToolProgress phase="CONVERTING" percent={null} label="Converting" />}
            <ToolActions
              primaryLabel="Convert to JSON"
              onPrimary={() => setSubmitted(input)}
              primaryDisabled={!input.trim() || job.working}
            />
            {output && <ToolResetLink onClick={handleDownload} label={`SAVE ${outputName}`} />}
          </>
        }
      >
        <ToolAsideSection label="SEPARATOR">
          <ToolChoice
            label="Separator"
            value={separator}
            onChange={setSeparator}
            options={SEPARATOR_OPTIONS}
          />
        </ToolAsideSection>

        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              ["Rows", result ? String(result.rows) : "—"],
              ["Columns", result ? String(result.cols) : "—"],
              ["Separator", result ? DELIMITER_NAMES[result.delimiter] : "—"],
            ]}
          />
          <span className="font-body text-[10.5px] leading-[1.5] text-text-muted">
            Quoted fields keep their commas and newlines; every value stays a string.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
