"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { ToolActions, ToolAside, ToolAsideSection, ToolChoice, ToolResetLink } from "@/components/tools/ToolAside";
import { CanvasHeader, CanvasStage, StatStrip, PANE_FOCUS, TEXT_PANE_BODY, TextPane, TextPanes } from "@/components/tools/ToolCanvas";
import { ToolProgress } from "@/components/tools/ToolControls";
import { ToolHint } from "@/components/tools/ToolScreen";
import { CANVAS_COLUMN, STAGE_GROW } from "@/components/workspace/shared";
import { useLatestRun } from "@/hooks/useLatestRun";
import { usePdfFile } from "@/hooks/usePdfFile";
import type { PagePair, PdfComparison } from "@/lib/tools/pdf-compare";
import type { DiffPart } from "@/lib/tools/text-diff";
import { triggerDownload } from "@/lib/utils/download";
import { cn } from "@/lib/utils/cn";

interface Report extends PdfComparison {
  labels: string[];
  changed: boolean[];
}

export function ComparePdfUI() {
  const before = usePdfFile();
  const after = usePdfFile();
  const [report, setReport] = useState<Report | null>(null);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState(0);
  const [show, setShow] = useState<"changed" | "all">("changed");
  const latest = useLatestRun();
  const stop = useRef<AbortController | null>(null);

  const forget = useCallback(() => {
    latest.cancel();
    stop.current?.abort();
    setReport(null);
    setWorking(false);
    setError(null);
  }, [latest]);
  useEffect(() => () => stop.current?.abort(), []);

  const run = async () => {
    if (!before.doc || !after.doc) return;
    forget();
    const isCurrent = latest.start();
    const controller = new AbortController();
    stop.current = controller;
    setWorking(true);
    setProgress(0);
    try {
      const { comparePdfs, isChanged, pairLabel } = await import("@/lib/tools/pdf-compare");
      const found = await comparePdfs(before.doc, after.doc, {
        signal: controller.signal,
        onProgress: (p) => isCurrent() && setProgress(p),
      });
      if (!isCurrent()) return;
      const changed = found.pairs.map(isChanged);
      setReport({ ...found, changed, labels: found.pairs.map(pairLabel) });
      setPicked(Math.max(0, changed.indexOf(true)));
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : "The two PDFs could not be compared.");
    } finally {
      if (isCurrent()) setWorking(false);
    }
  };

  const save = async () => {
    if (!report || !before.file || !after.file) return;
    const { comparisonAsText } = await import("@/lib/tools/pdf-compare");
    const text = await comparisonAsText([before.file.name, after.file.name], report);
    triggerDownload(new Blob([text], { type: "text/plain" }), "pdf-comparison.txt");
  };

  const changedCount = report?.changed.filter(Boolean).length ?? 0;
  const listed = report
    ? report.pairs.map((_, i) => i).filter((i) => show === "all" || report.changed[i])
    : [];
  const pair = report?.pairs[picked];
  const problem = before.problem ?? after.problem ?? error;

  const drop = (side: typeof before, label: string) =>
    side.file ? (
      <CanvasHeader
        file={side.file.name}
        meta={side.doc ? `${side.doc.numPages} ${side.doc.numPages === 1 ? "PAGE" : "PAGES"}` : undefined}
        trailing={label}
      />
    ) : (
      <DropZone
        accept=".pdf"
        compact={!!before.file || !!after.file}
        onFiles={([f]) => {
          if (!f) return;
          forget();
          void side.open(f);
        }}
        label={label === "BEFORE" ? "Drop the first PDF" : "Drop the PDF to compare it with"}
      />
    );

  return (
    <>
      <div className={CANVAS_COLUMN}>
        {drop(before, "BEFORE")}
        {before.file && drop(after, "AFTER")}
        {report && pair && before.doc && after.doc && (
          <>
            <PairView pair={pair} left={before.doc} right={after.doc} />
            <TextChanges
              left={pair.left ? report.leftText[pair.left - 1] : ""}
              right={pair.right ? report.rightText[pair.right - 1] : ""}
            />
          </>
        )}
        {report && (
          <StatStrip
            stats={[
              { label: "PAGES COMPARED", value: String(report.pairs.length), tone: "neutral" },
              { label: "DIFFERENT", value: String(changedCount) },
              { label: "THE SAME", value: String(report.pairs.length - changedCount), tone: "ok" },
            ]}
          />
        )}
        {problem && <ErrorMessage message={problem} />}
      </div>
      {before.file && (
        <ToolAside
          footer={
            <>
              {working && <ToolProgress phase="COMPARING" percent={progress} label="Comparing" />}
              {working ? (
                <ToolActions primaryLabel="Cancel" onPrimary={forget} />
              ) : report ? (
                <ToolActions
                  primaryLabel="Save the list"
                  onPrimary={() => void save()}
                />
              ) : (
                <ToolActions
                  primaryLabel="Compare"
                  onPrimary={() => void run()}
                  primaryDisabled={!before.doc || !after.doc}
                />
              )}
              {!working && (
                <ToolResetLink
                  onClick={() => {
                    forget();
                    before.close();
                    after.close();
                  }}
                  label="Start over"
                />
              )}
            </>
          }
        >
          {report ? (
            <ToolAsideSection label="PAGES">
              <ToolChoice
                label="Pages listed"
                fill
                value={show}
                onChange={setShow}
                options={[
                  { value: "changed", label: "Different" },
                  { value: "all", label: "All" },
                ]}
              />
              {changedCount === 0 && <ToolHint>No differences were found in the text or the look of any page.</ToolHint>}
              <ul className="m-0 flex max-h-72 list-none flex-col gap-1 overflow-y-auto p-0">
                {listed.map((i) => (
                  <li key={i}>
                    <button
                      type="button"
                      aria-pressed={i === picked}
                      onClick={() => setPicked(i)}
                      className={cn(
                        "w-full cursor-pointer rounded-md px-2.5 py-2 text-left font-body text-[13px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
                        i === picked ? "bg-accent/15 text-text-primary" : "text-neutral-300 hover:bg-bg-elevated",
                      )}
                    >
                      {report.labels[i]}
                    </button>
                  </li>
                ))}
              </ul>
            </ToolAsideSection>
          ) : (
            <ToolAsideSection label="WHAT IS COMPARED">
              <ToolHint>
                The words and the look of every page. Pages are matched by what they say, so one added page does not
                make every page after it count as changed.
              </ToolHint>
            </ToolAsideSection>
          )}
        </ToolAside>
      )}
    </>
  );
}

type Doc = NonNullable<ReturnType<typeof usePdfFile>["doc"]>;

/** Both pages side by side, with what differs tinted on each. */
function PairView({ pair, left, right }: { pair: PagePair; left: Doc; right: Doc }) {
  const leftRef = useRef<HTMLCanvasElement>(null);
  const rightRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    void (async () => {
      try {
        const { drawPair } = await import("@/lib/tools/pdf-compare");
        const { renderPageFromDoc } = await import("@/lib/tools/pdf-engine");
        const scale = 1.5;
        let pictures: (HTMLCanvasElement | null)[];
        if (pair.left && pair.right) {
          const drawn = await drawPair({ doc: left, page: pair.left }, { doc: right, page: pair.right }, scale);
          [drawn.left, drawn.right].forEach((canvas, side) => {
            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            ctx.fillStyle = side ? "rgba(34,160,80,0.35)" : "rgba(220,50,50,0.35)";
            for (const [column, row] of drawn.difference.cells) ctx.fillRect(column * 8, row * 8, 8, 8);
          });
          pictures = [drawn.left, drawn.right];
        } else {
          pictures = [
            pair.left ? await renderPageFromDoc(left, pair.left, scale) : null,
            pair.right ? await renderPageFromDoc(right, pair.right, scale) : null,
          ];
        }
        if (stopped) return;
        [leftRef, rightRef].forEach((ref, i) => {
          const picture = pictures[i];
          if (!ref.current || !picture) return;
          ref.current.width = picture.width;
          ref.current.height = picture.height;
          ref.current.getContext("2d")?.drawImage(picture, 0, 0);
        });
        setFailed(null);
      } catch (err) {
        if (!stopped) setFailed(err instanceof Error ? err.message : "This page could not be drawn.");
      }
    })();
    return () => {
      stopped = true;
    };
  }, [pair, left, right]);

  return (
    <CanvasStage className={cn(STAGE_GROW, "grid min-h-[260px] grid-cols-2 gap-3 p-3")}>
      {([pair.left, pair.right] as const).map((page, i) => (
        <div key={i} className="flex min-h-0 min-w-0 flex-col items-center gap-2">
          <span className="font-mono text-[12px] text-text-muted">
            {i ? "After" : "Before"}
            {page ? `, page ${page}` : ": no such page"}
          </span>
          {page && (
            <canvas
              ref={i ? rightRef : leftRef}
              role="img"
              aria-label={`${i ? "After" : "Before"}, page ${page}`}
              className="min-h-0 max-w-full flex-1 object-contain"
            />
          )}
        </div>
      ))}
      {failed && <span className="col-span-2 text-center text-[13px] text-text-muted">{failed}</span>}
    </CanvasStage>
  );
}

function TextChanges({ left, right }: { left: string; right: string }) {
  const [parts, setParts] = useState<DiffPart[]>([]);
  useEffect(() => {
    let stopped = false;
    void import("@/lib/tools/text-diff").then(({ diffTexts }) => {
      if (!stopped) setParts(left === right ? [] : diffTexts(left, { right, mode: "words" }));
    });
    return () => {
      stopped = true;
    };
  }, [left, right]);
  if (parts.length === 0) return null;
  return (
    <TextPanes columns={1}>
      <TextPane tone="out" label="Text changes">
        <div tabIndex={0} role="region" aria-label="Text changes" className={cn(TEXT_PANE_BODY, PANE_FOCUS, "max-h-48")}>
          {parts.map((part, i) => (
            <span
              key={i}
              className={
                part.added
                  ? "bg-success/20 text-success"
                  : part.removed
                    ? "bg-error/10 text-error line-through"
                    : "text-neutral-300"
              }
            >
              {part.value}
            </span>
          ))}
        </div>
      </TextPane>
    </TextPanes>
  );
}
