import { useEffect, useMemo, useState } from "react";
import { runTextJob } from "@/lib/workers/text-client";
import type { TextJobName, TextJobs } from "@/lib/workers/text-jobs";

/** Up to this many characters a conversion is quicker than the trip to a worker. */
const INLINE_LIMIT = 100_000;

interface Outcome<T> {
  /** The inputs this answers, so a late answer never shows under newer ones. */
  text: string;
  options: unknown;
  value: T | null;
  error: string | null;
}

/**
 * The result of a text conversion, recomputed when the text or options change.
 *
 * Small inputs are converted during render, so typing shows its result at once.
 * Large ones go to a worker, so the page keeps scrolling and a newer keystroke
 * cancels the older run. `options` must be memoised by the caller.
 */
export function useTextJob<K extends TextJobName>(
  job: K,
  run: TextJobs[K],
  text: string,
  options: Parameters<TextJobs[K]>[1],
  inlineLimit = INLINE_LIMIT,
): { value: ReturnType<TextJobs[K]> | null; working: boolean; error: string | null } {
  type Result = ReturnType<TextJobs[K]>;
  const inline = text.length <= inlineLimit || typeof Worker === "undefined";

  const immediate = useMemo(
    () =>
      inline ? (run as (text: string, options: unknown) => Result)(text, options) : null,
    [inline, run, text, options],
  );

  const [outcome, setOutcome] = useState<Outcome<Result> | null>(null);
  useEffect(() => {
    if (inline) return;
    const controller = new AbortController();
    const settle = (value: Result | null, error: string | null) => {
      if (!controller.signal.aborted) setOutcome({ text, options, value, error });
    };
    runTextJob(job, text, options, controller.signal).then(
      (value) => settle(value, null),
      (err) => settle(null, err instanceof Error ? err.message : "Conversion failed"),
    );
    return () => controller.abort();
  }, [inline, job, text, options]);

  if (inline) return { value: immediate, working: false, error: null };
  if (outcome?.text !== text || outcome.options !== options) {
    return { value: null, working: true, error: null };
  }
  return { value: outcome.value, working: false, error: outcome.error };
}
