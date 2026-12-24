"use client";

import { useCallback, useState } from "react";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import TurndownService from "turndown";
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
  ToolOutput,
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

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });

export function HtmlToMarkdownUI() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("page");
  const open = useOpenTextFile(
    (text, fileName) => {
      setInput(text);
      setName(fileName.replace(/\.[^.]+$/, ""));
    },
    { accept: ".html,.htm,.txt,text/html" },
  );

  const handleConvert = useCallback(() => {
    setError("");
    setOutput("");
    if (!input.trim()) return;
    try {
      setOutput(turndown.turndown(input));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to convert HTML");
    }
  }, [input]);

  return (
    <>
      {/* ── Canvas: the doc's two-up IN / OUT panes ────────── */}
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={output ? 2 : 1}>
          <TextPane
            label="Input HTML"
            lines={lineCount(input)}
            size={formatFileSize(new Blob([input]).size)}
            action={open.button}
          >
            <textarea
              value={input}
              {...open.dropProps}
              onChange={(e) => setInput(e.target.value)}
              placeholder={"<h1>Hello World</h1>\n<p>This is <strong>bold</strong> and <em>italic</em>.</p>"}
              aria-label="Input HTML"
              className={TEXT_PANE_BODY}
            />
          </TextPane>

          {output && (
            <TextPane
              tone="out"
              label="Markdown Output"
              lines={lineCount(output)}
              size={formatFileSize(new Blob([output]).size)}
              action={<ResultActions text={output} fileName={`${name}.md`} type="text/markdown" />}
            >
              <pre
                tabIndex={0}
                role="region"
                className={cn(TEXT_PANE_BODY, PANE_FOCUS)}
                aria-label="Markdown output"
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
            primaryLabel="Convert to Markdown"
            onPrimary={handleConvert}
            primaryDisabled={!input.trim()}
          />
        }
      >
        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              ["In", `${input.length} chars`],
              ["Out", output ? `${output.length} chars` : "—"],
            ]}
          />
          <span className="font-body text-[10.5px] leading-[1.5] text-text-muted">
            Links, images, headings and lists are preserved; inline styles are dropped.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
