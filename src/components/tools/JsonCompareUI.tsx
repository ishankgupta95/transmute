"use client";

import { useMemo, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { ResultActions, TextInput, useOpenTextFile } from "@/components/tools/OpenTextFile";
import { ToolActions, ToolAside, ToolAsideSection, ToolChoice, ToolOutput } from "@/components/tools/ToolAside";
import { CanvasFootnote, lineCount, PANE_FOCUS, TEXT_PANE_BODY, TextPane, TextPanes } from "@/components/tools/ToolCanvas";
import { ToolProgress } from "@/components/tools/ToolControls";
import { ToolHint } from "@/components/tools/ToolScreen";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { useTextJob } from "@/hooks/useTextJob";
import { changesAsText, compareJson, MAX_CHANGES, type ChangeKind } from "@/lib/tools/json-compare";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

const ACCEPT = ".json,.txt,application/json";
const INLINE_LIMIT = 50_000;
const DRAWN = 500;
const TONE: Record<ChangeKind, string> = {
  added: "text-success",
  removed: "text-error",
  changed: "text-warning",
};
const short = (text: string) => (text.length > 400 ? `${text.slice(0, 400)}…` : text);

export function JsonCompareUI() {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [lists, setLists] = useState<"order" | "any">("order");
  const options = useMemo(() => ({ right, anyOrder: lists === "any" }), [right, lists]);
  const { value, working, error } = useTextJob(
    "compareJson",
    compareJson,
    left,
    options,
    right.length > INLINE_LIMIT ? -1 : INLINE_LIMIT,
  );
  const openLeft = useOpenTextFile(setLeft, { accept: ACCEPT });
  const openRight = useOpenTextFile(setRight, { accept: ACCEPT });

  const changes = value?.changes ?? [];
  const both = !!left.trim() && !!right.trim();
  const compared = both && !!value && !value.errors.left && !value.errors.right;
  const count = (kind: ChangeKind) => (compared ? String(changes.filter((c) => c.kind === kind).length) : "—");
  const problems = [
    openLeft.error || openRight.error || error,
    value?.errors.left && `The first JSON has a mistake. ${value.errors.left}`,
    value?.errors.right && `The second JSON has a mistake. ${value.errors.right}`,
  ].filter((p): p is string => !!p);

  const pane = (label: string, text: string, set: (v: string) => void, open: typeof openLeft) => (
    <TextPane label={label} lines={lineCount(text)} size={formatFileSize(new Blob([text]).size)} action={open.button}>
      <TextInput
        {...open.dropProps}
        value={text}
        onValue={set}
        placeholder='{"name": "Alice", "tags": ["a", "b"]}'
        aria-label={label}
        className={TEXT_PANE_BODY}
      />
    </TextPane>
  );

  return (
    <>
      <div className={CANVAS_COLUMN}>
        <TextPanes>
          {pane("Before", left, setLeft, openLeft)}
          {pane("After", right, setRight, openRight)}
        </TextPanes>
        {problems.map((p) => (
          <ErrorMessage key={p} message={p} />
        ))}
        {compared && (
          <TextPanes columns={1}>
            <TextPane
              tone="out"
              label="Differences"
              action={
                changes.length > 0 && (
                  <ResultActions text={changesAsText(changes)} fileName="json-differences.txt" type="text/plain" />
                )
              }
            >
              <div tabIndex={0} role="region" aria-label="Differences" className={cn(TEXT_PANE_BODY, PANE_FOCUS, "max-h-96")}>
                {changes.length === 0 && "The two are the same. Spacing and the order of names are not differences."}
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {changes.slice(0, DRAWN).map((c, i) => (
                    <li key={i} className="break-words">
                      <span className={TONE[c.kind]}>{c.kind}</span>{" "}
                      <span className="text-text-primary">{c.path}</span>
                      {c.before !== undefined && (
                        <div className="pl-4 whitespace-pre-wrap text-error">− {short(c.before)}</div>
                      )}
                      {c.after !== undefined && (
                        <div className="pl-4 whitespace-pre-wrap text-success">+ {short(c.after)}</div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </TextPane>
          </TextPanes>
        )}
        {changes.length > DRAWN && (
          <CanvasFootnote>
            Showing the first {DRAWN} of {value?.more ? `more than ${MAX_CHANGES.toLocaleString()}` : changes.length.toLocaleString()}{" "}
            differences
          </CanvasFootnote>
        )}
      </div>
      <ToolAside
        footer={
          <>
            {working && <ToolProgress phase="COMPARING" percent={null} label="Comparing" />}
            <ToolActions
              primaryLabel="Swap"
              onPrimary={() => {
                setLeft(right);
                setRight(left);
              }}
              primaryDisabled={!left && !right}
            />
          </>
        }
      >
        <ToolAsideSection label="LISTS">
          <ToolChoice
            label="Lists"
            fill
            value={lists}
            onChange={setLists}
            options={[
              { value: "order", label: "Order matters" },
              { value: "any", label: "Any order" },
            ]}
          />
          <ToolHint>
            {lists === "order"
              ? "Moving an item in a list counts as a difference."
              : "A list with the same items in another order counts as the same."}
          </ToolHint>
        </ToolAsideSection>
        <ToolAsideSection label="FOUND">
          <ToolOutput
            rows={[
              ["Added", count("added")],
              ["Removed", count("removed")],
              ["Changed", count("changed")],
            ]}
          />
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
