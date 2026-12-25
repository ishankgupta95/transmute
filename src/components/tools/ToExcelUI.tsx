"use client";

import { useCallback, useMemo, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { DownloadButton } from "@/components/tools/DownloadButton";
import { TextInput, useOpenTextFile } from "@/components/tools/OpenTextFile";
import { ToolActions, ToolAside, ToolChoice, ToolResetLink } from "@/components/tools/ToolAside";
import { lineCount, StatStrip, PANE_FOCUS, TEXT_PANE_BODY, TextPane, TextPanes } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup, ToolProgress } from "@/components/tools/ToolControls";
import { ToolHint } from "@/components/tools/ToolScreen";
import { WarningMessage } from "@/components/tools/WarningMessage";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { useLatestRun } from "@/hooks/useLatestRun";
import { useTextJob } from "@/hooks/useTextJob";
import { toSheets, type SheetOptions } from "@/lib/tools/xlsx-write";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

const COPY = {
  csv: {
    label: "Input CSV",
    placeholder: "name,joined,score\nAlice,2024-03-01,91.5\nBob,2024-04-12,88",
    accept: ".csv,.tsv,.txt,text/csv",
  },
  json: {
    label: "Input JSON",
    placeholder: '[{"name": "Alice", "score": 91.5}, {"name": "Bob", "score": 88}]',
    accept: ".json,.txt,application/json",
  },
} as const;

const SEPARATORS: readonly { value: SheetOptions["separator"]; label: string }[] = [
  { value: "auto", label: "Detect" },
  { value: ",", label: "Comma" },
  { value: ";", label: "Semicolon" },
  { value: "\t", label: "Tab" },
  { value: "|", label: "Pipe" },
];

export function ToExcelUI({ from }: { from: "csv" | "json" }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("data");
  const [separator, setSeparator] = useState<SheetOptions["separator"]>("auto");
  const [typed, setTyped] = useState(true);
  const [made, setMade] = useState<{ blob: Blob; for: unknown } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const latest = useLatestRun();
  const copy = COPY[from];

  const options = useMemo<SheetOptions>(() => ({ from, separator, typed }), [from, separator, typed]);
  const { value, working, error } = useTextJob("toSheets", toSheets, text, options);
  const open = useOpenTextFile(
    (next, fileName) => {
      setText(next);
      setName(fileName.replace(/\.[^.]+$/, ""));
    },
    { accept: copy.accept },
  );

  const create = useCallback(async () => {
    if (!value) return;
    const isCurrent = latest.start();
    setZipError(null);
    setProgress(0);
    try {
      const { zipWorkbook } = await import("@/lib/tools/xlsx-zip");
      const blob = await zipWorkbook(value.sheets, name, (p) => isCurrent() && setProgress(p));
      if (isCurrent()) setMade({ blob, for: value });
    } catch (err) {
      if (isCurrent()) setZipError(err instanceof Error ? err.message : "The workbook could not be made.");
    } finally {
      if (isCurrent()) setProgress(null);
    }
  }, [latest, name, value]);

  // A workbook belongs to the text it was made from; anything newer replaces it.
  const ready = made && made.for === value ? made.blob : null;
  const usable = !!value && !value.error && value.sheets.length > 0;
  const problem = open.error || error || value?.error || zipError;

  return (
    <>
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={usable ? 2 : 1}>
          <TextPane
            label={copy.label}
            lines={lineCount(text)}
            size={formatFileSize(new Blob([text]).size)}
            action={open.button}
          >
            <TextInput
              {...open.dropProps}
              value={text}
              onValue={setText}
              placeholder={copy.placeholder}
              aria-label={copy.label}
              className={TEXT_PANE_BODY}
            />
          </TextPane>
          {usable && (
            <TextPane tone="out" label="Sheet">
              <div tabIndex={0} role="region" aria-label="Sheet preview" className={cn(TEXT_PANE_BODY, PANE_FOCUS, "overflow-auto p-0")}>
                <table className="border-collapse font-mono text-[12px]">
                  <thead>
                    <tr>
                      {value.preview[0].map((h, i) => (
                        <th key={i} scope="col" className="sticky top-0 max-w-60 truncate border border-border bg-bg-elevated px-2 py-1.5 text-left text-text-primary">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {value.preview.slice(1).map((row, i) => (
                      <tr key={i}>
                        {row.map((v, c) => (
                          <td key={c} className="max-w-60 truncate border border-border px-2 py-1.5 text-neutral-300">
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </TextPane>
          )}
        </TextPanes>
        <StatStrip
          stats={[
            { label: "ROWS", value: usable ? value.rows.toLocaleString() : "—" },
            { label: "COLUMNS", value: usable ? value.cols.toLocaleString() : "—" },
            { label: "OUT", value: ready ? formatFileSize(ready.size) : "—", tone: "ok" },
          ]}
        />
        {value?.notes.map((n) => <WarningMessage key={n} message={n} />)}
        {problem && <ErrorMessage message={problem} />}
      </div>
      <ToolAside
        footer={
          <>
            {(working || progress !== null) && (
              <ToolProgress phase="CONVERTING" percent={progress} label="Converting" />
            )}
            {ready ? (
              <DownloadButton blob={ready} fileName={`${name}.xlsx`} className="w-full justify-center" />
            ) : (
              <ToolActions
                primaryLabel="Create Excel file"
                onPrimary={() => void create()}
                primaryDisabled={!usable || working || progress !== null}
              />
            )}
            {text && <ToolResetLink onClick={() => setText("")} label="Start over" />}
          </>
        }
      >
        <ToolControlGroup>
          {from === "csv" && (
            <ToolControl label="SEPARATOR">
              <ToolChoice label="Separator" value={separator} onChange={setSeparator} options={SEPARATORS} />
            </ToolControl>
          )}
          <ToolControl label="VALUES">
            <ToolChoice
              label="Values"
              fill
              value={typed ? "typed" : "text"}
              onChange={(v) => setTyped(v === "typed")}
              options={[
                { value: "typed", label: "Numbers and dates" },
                { value: "text", label: "All text" },
              ]}
            />
            <ToolHint>
              {typed
                ? "Numbers and dates like 2024-03-01 can be added up and sorted in Excel. Codes such as 007 and long card numbers stay as text, so no digit is lost."
                : "Every cell holds exactly the characters in your file."}
            </ToolHint>
          </ToolControl>
        </ToolControlGroup>
      </ToolAside>
    </>
  );
}
