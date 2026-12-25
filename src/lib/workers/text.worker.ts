/// <reference lib="webworker" />
import type { PoolWorkerRequest, PoolWorkerResponse } from "./pool";
import { TEXT_JOBS, type TextJobName } from "./text-jobs";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (event: MessageEvent<PoolWorkerRequest>) => {
  const { id, payload } = event.data;
  const { job, text, options } = payload as { job: TextJobName; text: string; options: unknown };
  try {
    const run = TEXT_JOBS[job] as (text: string, options: unknown) => unknown;
    self.postMessage({ id, type: "done", result: run(text, options) } satisfies PoolWorkerResponse);
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      message: err instanceof Error ? err.message : "Conversion failed",
    } satisfies PoolWorkerResponse);
  }
};
