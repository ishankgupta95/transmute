"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { CutNote, cutPreview, ResultActions, TextInput, useOpenTextFile } from "@/components/tools/OpenTextFile";
import { ToolActions, ToolAside, ToolAsideSection, ToolChoice, ToolOutput } from "@/components/tools/ToolAside";
import { lineCount, PANE_FOCUS, TEXT_PANE_BODY, TextPane, TextPanes } from "@/components/tools/ToolCanvas";
import { ToolHint } from "@/components/tools/ToolScreen";
import { WarningMessage } from "@/components/tools/WarningMessage";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { triggerDownload } from "@/lib/utils/download";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { xmlToJson } from "@/lib/tools/xml-to-json";
import { cn } from "@/lib/utils/cn";

export function XmlToJsonUI() {
  const [input, setInput] = useState("");
  const [name, setName] = useState("data");
  const [typed, setTyped] = useState<"text" | "typed">("text");
  const [attributes, setAttributes] = useState<"keep" | "drop">("keep");
  const open = useOpenTextFile(
    (text, fileName) => {
      setInput(text);
      setName(fileName.replace(/\.[^.]+$/, ""));
    },
    { accept: ".xml,.rss,.svg,.xsd,.txt,text/xml" },
  );

  // Only the page has an XML parser, so a big file is converted between keystrokes.
  const text = useDeferredValue(input);
  const { result, error } = useMemo(() => {
    if (!text.trim()) return { result: null, error: null };
    try {
      return { result: xmlToJson(text, { typed: typed === "typed", attributes: attributes === "keep" }), error: null };
    } catch (err) {
      return { result: null, error: err instanceof Error ? err.message : "This is not valid XML." };
    }
  }, [text, typed, attributes]);
  const json = result?.json ?? "";
  const shown = useMemo(() => cutPreview(json), [json]);

  return (
    <>
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={json ? 2 : 1}>
          <TextPane
            label="Input XML"
            lines={lineCount(input)}
            size={formatFileSize(new Blob([input]).size)}
            action={open.button}
          >
            <TextInput
              {...open.dropProps}
              value={input}
              onValue={setInput}
              placeholder='<order id="7"><item>Tea</item><item>Milk</item></order>'
              aria-label="Input XML"
              className={TEXT_PANE_BODY}
            />
          </TextPane>
          {json && (
            <TextPane
              tone="out"
              label="JSON output"
              lines={lineCount(json)}
              size={formatFileSize(new Blob([json]).size)}
              action={<ResultActions text={json} fileName={`${name}.json`} type="application/json" />}
            >
              <pre tabIndex={0} role="region" aria-label="JSON output" className={cn(TEXT_PANE_BODY, PANE_FOCUS)}>
                {shown}
              </pre>
            </TextPane>
          )}
        </TextPanes>
        <CutNote shown={shown.length} total={json.length} />
        {result?.mixed && (
          <WarningMessage message="Some elements mix text with other elements, as a paragraph with a bold word does. JSON can't hold where each piece of text stood, so it is joined under #text." />
        )}
        {(open.error || error) && <ErrorMessage message={open.error || error} />}
      </div>
      <ToolAside
        footer={
          <ToolActions
            primaryLabel="Save JSON"
            onPrimary={() => triggerDownload(new Blob([json], { type: "application/json" }), `${name}.json`)}
            primaryDisabled={!json}
          />
        }
      >
        <ToolAsideSection label="VALUES">
          <ToolChoice
            label="Values"
            fill
            value={typed}
            onChange={setTyped}
            options={[
              { value: "text", label: "All text" },
              { value: "typed", label: "Read numbers" },
            ]}
          />
          <ToolHint>
            {typed === "text"
              ? "Every value is text, as it is in XML."
              : "12 and true become real values. Codes such as 007 stay text."}
          </ToolHint>
        </ToolAsideSection>
        <ToolAsideSection label="ATTRIBUTES">
          <ToolChoice
            label="Attributes"
            fill
            value={attributes}
            onChange={setAttributes}
            options={[
              { value: "keep", label: "Keep" },
              { value: "drop", label: "Leave out" },
            ]}
          />
          <ToolHint>An attribute gets an @ in front of its name, so it can&apos;t clash with an element.</ToolHint>
        </ToolAsideSection>
        <ToolAsideSection label="OUTPUT">
          <ToolOutput rows={[["Elements", result ? result.elements.toLocaleString() : "—"]]} />
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
