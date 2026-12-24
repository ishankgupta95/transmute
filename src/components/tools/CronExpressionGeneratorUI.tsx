"use client";

import { useCallback, useMemo, useState } from "react";
import { useIsClient } from "@/hooks/useIsClient";

import {
  ToolActions,
  ToolAside,
  ToolAsideSection,
} from "@/components/tools/ToolAside";
import {
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import { cn } from "@/lib/utils/cn";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { useCopied } from "@/hooks/useCopied";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { nextCronRuns, parseCron, type CronFieldKind } from "@/lib/tools/cron";

/**
 * Focus ring for the keyboard-focusable text panes below. It cannot live in
 * `TEXT_PANE_BODY` today, and it needs `outline-solid` of its own:
 * `TEXT_PANE_BODY` ends in `focus:outline-none`, which sets
 * `--tw-outline-style: none`, and a bare `focus-visible:outline-2` resolves
 * its style from that same variable — so the ring would compile to nothing.
 */
const PANE_FOCUS =
  "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent";

/**
 * The doc's one field box, from the RANGE strip:
 * `height:30px;border-radius:7px;background:var(--color-surface);border:1px
 * solid var(--color-divider);font:400 12px/1 'IBM Plex Mono';padding:0 10px`.
 * The same shape `RangeField` and the regex pattern input already wear.
 */
const FIELD_CLASS =
  "h-[30px] rounded-[7px] border border-border bg-bg-elevated px-2.5 font-mono text-xs leading-none text-text-primary focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const MINUTES = ["*", ...Array.from({ length: 60 }, (_, i) => String(i))];
const HOURS = ["*", ...Array.from({ length: 24 }, (_, i) => String(i))];
const DAYS = ["*", ...Array.from({ length: 31 }, (_, i) => String(i + 1))];
const MONTHS = ["*", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const MONTH_NAMES = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["*", "0", "1", "2", "3", "4", "5", "6"];
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function cronValueName(kind: CronFieldKind, v: string): string {
  if (kind === "month") return MONTH_NAMES[Number(v)] || v;
  if (kind === "weekday") return WEEKDAY_NAMES[Number(v) % 7] ?? v; // 7 = Sunday too
  return v;
}

function listWords(values: string[]): string {
  if (values.length <= 1) return values[0] ?? "";
  return `${values.slice(0, -1).join(", ")} and ${values[values.length - 1]}`;
}

const isPlainValue = (f: string) => /^\d+$/.test(f);

/**
 * One field as words. The old describer only knew `*` and plain values, so
 * the manual input's lists/ranges/steps leaked through raw — "At minute * /5
 * of every hour on day 1,15 of the month". `null` means unrestricted.
 */
function describeCronField(field: string, kind: CronFieldKind): string | null {
  if (field === "*") return null;
  const [base, step] = field.split("/");
  if (step !== undefined) {
    const every = `every ${step} ${kind}s`;
    if (base === "*" || base === "") return every;
    if (base.includes("-")) {
      const [a, b] = base.split("-");
      return `${every} from ${cronValueName(kind, a)} through ${cronValueName(kind, b)}`;
    }
    return `${every} starting at ${cronValueName(kind, base)}`;
  }
  if (field.includes(",")) {
    return listWords(field.split(",").map((v) => cronValueName(kind, v.trim())));
  }
  if (field.includes("-")) {
    const [a, b] = field.split("-");
    return `${cronValueName(kind, a)} through ${cronValueName(kind, b)}`;
  }
  return cronValueName(kind, field);
}

function describeCron(parts: readonly string[]): string {
  const [min, hour, day, month, weekday] = parts;
  const pieces: string[] = [];

  // Time of day. Plain values keep the tight forms; lists/ranges/steps get
  // the field describer.
  if (min === "*" && hour === "*") pieces.push("Every minute");
  else if (isPlainValue(min) && isPlainValue(hour))
    pieces.push(`At ${hour.padStart(2, "0")}:${min.padStart(2, "0")}`);
  else if (isPlainValue(min) && hour === "*") pieces.push(`At minute ${min} of every hour`);
  else if (min === "*" && isPlainValue(hour)) pieces.push(`Every minute of hour ${hour}`);
  else {
    const minPhrase =
      min === "*"
        ? "Every minute"
        : min.includes("/")
          ? (describeCronField(min, "minute") ?? "").replace(/^every/, "Every")
          : `At minute${/[,-]/.test(min) ? "s" : ""} ${describeCronField(min, "minute")}`;
    const hourPhrase =
      hour === "*"
        ? null
        : hour.includes("/")
          ? describeCronField(hour, "hour")
          : `of hour${/[,-]/.test(hour) ? "s" : ""} ${describeCronField(hour, "hour")}`;
    pieces.push(hourPhrase ? `${minPhrase} ${hourPhrase}` : minPhrase);
  }

  if (day !== "*") {
    pieces.push(
      day.includes("/")
        ? `on ${describeCronField(day, "day")} of the month`
        : `on day${/[,-]/.test(day) ? "s" : ""} ${describeCronField(day, "day")} of the month`,
    );
  }
  if (month !== "*") {
    pieces.push(
      month.includes("/")
        ? `${describeCronField(month, "month")}`
        : `in ${describeCronField(month, "month")}`,
    );
  }
  if (weekday !== "*") {
    // Both day fields restricted means OR, not AND — say so, because "on day 15
    // on Mon" reads as an intersection and would badly mislead.
    const joiner = day !== "*" ? "or on" : "on";
    pieces.push(`${joiner} ${describeCronField(weekday, "weekday")}`);
  }

  return pieces.join(" ");
}

export function CronExpressionGeneratorUI() {
  const [minute, setMinute] = useState("0");
  const [hour, setHour] = useState("9");
  const [day, setDay] = useState("*");
  const [month, setMonth] = useState("*");
  const [weekday, setWeekday] = useState("1");
  const [manualInput, setManualInput] = useState("");
  /*
    Ownership of the field, tracked separately from its content. `manualInput ||
    builderExpression` meant clearing the field fell back to the builder — which
    `handleManualChange` had just synced to the very value being deleted — so
    select-all-delete visibly did nothing.
  */
  const [manualActive, setManualActive] = useState(false);
  const { copied, copy } = useCopied();

  const expression = manualActive
    ? manualInput
    : `${minute} ${hour} ${day} ${month} ${weekday}`;
  const parsed = useMemo(() => parseCron(expression), [expression]);
  const description = parsed.ok ? describeCron(parsed.schedule.fields) : "Invalid expression";

  // Finding the next runs reads the wall clock and formats with `toLocaleString`, so it
  // cannot run during the build-time prerender that `output: "export"` does —
  // the server HTML would carry the build machine's date and locale and then
  // disagree with the browser on hydration. Gate it on the client instead.
  // (`describeCron` is pure, so the description renders on the server fine.)
  const isClient = useIsClient();
  const nextRuns = useMemo(
    () =>
      isClient && parsed.ok
        ? nextCronRuns(parsed.schedule, 5, new Date()).map((run) => run.toLocaleString())
        : [],
    [isClient, parsed],
  );
  const problem = !parsed.ok
    ? // Nothing to complain about while the field is simply empty.
      expression.trim() && parsed.error
    : isClient && nextRuns.length === 0
      ? "This schedule never runs: no month it allows has that day."
      : null;

  const handleCopy = useCallback(() => {
    void copy(expression);
  }, [copy, expression]);

  const handleManualChange = useCallback((val: string) => {
    setManualActive(true);
    setManualInput(val);
    const typed = parseCron(val);
    if (typed.ok) {
      const [min, hr, dom, mon, dow] = typed.schedule.fields;
      setMinute(min);
      setHour(hr);
      setDay(dom);
      setMonth(mon);
      setWeekday(dow);
    }
  }, []);

  return (
    <>
      {/* ── Canvas: the expression and what it will actually do ─ */}
      <div className={CANVAS_COLUMN}>
        <TextPanes columns={nextRuns.length > 0 ? 2 : 1}>
          <TextPane label="Cron Expression" lines={1}>
            <input
              type="text"
              value={expression}
              onChange={(e) => handleManualChange(e.target.value)}
              placeholder="0 9 * * 1"
              aria-label="Cron expression"
              className={cn(TEXT_PANE_BODY, "min-h-0 flex-none py-4 text-[20px] tracking-[0.04em] md:text-[24px]")}
            />
            <p className="m-0 border-t border-border px-3.5 py-3.5 font-body text-[15px] leading-[1.5] text-text-primary">
              {description}
            </p>
          </TextPane>

          {nextRuns.length > 0 && (
            <TextPane tone="out" label="Next 5 Run Times" lines={nextRuns.length}>
              <div
                tabIndex={0}
                role="region"
                aria-label="Next 5 run times"
                className={cn(TEXT_PANE_BODY, "flex flex-col gap-1.5", PANE_FOCUS)}
              >
                {nextRuns.map((run, i) => (
                  <span key={i} className="text-neutral-300">
                    {run}
                  </span>
                ))}
              </div>
            </TextPane>
          )}
        </TextPanes>
        {problem && <ErrorMessage message={problem} />}
      </div>

      {/* ── Controls: the doc's right-hand rail / bottom sheet ── */}
      <ToolAside
        footer={
          <ToolActions
            primaryLabel={copied ? "Copied!" : "Copy"}
            onPrimary={handleCopy}
            primaryDisabled={!parsed.ok}
          />
        }
      >
        <ToolAsideSection label="BUILDER">
          {/* Minute alone has 61 choices, so these stay selects rather than chips. */}
          <div className="flex flex-col gap-2">
            {[
              { label: "Minute", value: minute, options: MINUTES, set: (v: string) => { setMinute(v); setManualInput(""); setManualActive(false); } },
              { label: "Hour", value: hour, options: HOURS, set: (v: string) => { setHour(v); setManualInput(""); setManualActive(false); } },
              { label: "Day", value: day, options: DAYS, set: (v: string) => { setDay(v); setManualInput(""); setManualActive(false); } },
              { label: "Month", value: month, options: MONTHS, set: (v: string) => { setMonth(v); setManualInput(""); setManualActive(false); } },
              { label: "Weekday", value: weekday, options: WEEKDAYS, set: (v: string) => { setWeekday(v); setManualInput(""); setManualActive(false); } },
            ].map((field) => (
              <div key={field.label} className="flex items-center gap-2">
                {/* The doc's control label row: `font:400 12.5px/1.2;
                    color:var(--color-neutral-300)`. */}
                <label className="w-16 shrink-0 font-body text-[13px] leading-[1.2] text-neutral-300">
                  {field.label}
                </label>
                <select
                  value={field.value}
                  onChange={(e) => field.set(e.target.value)}
                  aria-label={field.label}
                  className={cn(FIELD_CLASS, "min-w-0 flex-1")}
                >
                  {field.options.map((o) => {
                    let label = o;
                    if (field.label === "Weekday" && o !== "*") label = WEEKDAY_NAMES[Number(o)];
                    if (field.label === "Month" && o !== "*") label = MONTH_NAMES[Number(o)];
                    return <option key={o} value={o}>{label}</option>;
                  })}
                </select>
              </div>
            ))}
          </div>
          <span className="font-body text-[12px] leading-[1.5] text-text-muted">
            <code className="font-mono">*</code> means every. Type ranges, lists or steps
            (<code className="font-mono">1-5</code>, <code className="font-mono">1,15</code>,{" "}
            <code className="font-mono">*/5</code>) or names (<code className="font-mono">MON-FRI</code>)
            straight into the expression field.
          </span>
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
