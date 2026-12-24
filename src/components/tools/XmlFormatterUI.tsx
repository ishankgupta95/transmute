"use client";

import { useCallback, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import {
  CutNote,
  cutPreview,
  ResultActions,
  useOpenTextFile,
} from "@/components/tools/OpenTextFile";
import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
  ToolChoice,
} from "@/components/tools/ToolAside";
import {
  lineCount,
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import { formatXml, minifyXml } from "@/lib/tools/xml-format";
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

export function XmlFormatterUI() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"format" | "minify">("format");
  const [name, setName] = useState("data");
  const open = useOpenTextFile(
    (text, fileName) => {
      setInput(text);
      setName(fileName.replace(/\.[^.]+$/, ""));
    },
    { accept: ".xml,.svg,.rss,.xsd,.xsl,.txt,text/xml" },
  );

  /*
    Takes its inputs as parameters so the MODE chip can re-run it immediately,
    the way JsonFormatterUI already does. Flipping to Minify used to leave the
    pretty-printed output on screen under a lit "Minify" chip — a claim the
    control no longer backed.
  */
  const runFormat = useCallback((text: string, m: "format" | "minify") => {
    setError("");
    setOutput("");
    if (!text.trim()) return;
    try {
      setOutput(m === "format" ? formatXml(text) : minifyXml(text));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid XML");
    }
  }, []);

  return (
    <>
      {/* ── Canvas: the doc's two-up IN / OUT panes ────────── */}
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={output ? 2 : 1}>
          <TextPane
            label="Input XML"
            lines={lineCount(input)}
            size={formatFileSize(new Blob([input]).size)}
            action={open.button}
          >
            <textarea
              value={input}
              {...open.dropProps}
              onChange={(e) => setInput(e.target.value)}
              placeholder='<root><item id="1"><name>Test</name></item></root>'
              aria-label="Input XML"
              className={TEXT_PANE_BODY}
            />
          </TextPane>

          {output && (
            <TextPane
              tone="out"
              label="Output"
              lines={lineCount(output)}
              size={formatFileSize(new Blob([output]).size)}
              action={<ResultActions text={output} fileName={`${name}.xml`} type="application/xml" />}
            >
              <pre
                tabIndex={0}
                role="region"
                className={cn(TEXT_PANE_BODY, PANE_FOCUS)}
                aria-label="Formatted XML"
              >
                {cutPreview(output)}
              </pre>
            </TextPane>
          )}
        </TextPanes>

        <CutNote shown={cutPreview(output).length} total={output.length} />
        {(open.error || error) && <ErrorMessage message={open.error || error} />}
      </div>

      <ToolAside
        footer={
          <ToolActions
            primaryLabel={mode === "format" ? "Format XML" : "Minify XML"}
            onPrimary={() => runFormat(input, mode)}
            primaryDisabled={!input.trim()}
          />
        }
      >
        <ToolAsideSection label="MODE">
          <ToolChoice
            label="Output mode"
            fill
            value={mode}
            onChange={(m) => {
              setMode(m);
              runFormat(input, m);
            }}
            options={[
              { value: "format" as const, label: "Format" },
              { value: "minify" as const, label: "Minify" },
            ]}
          />
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
