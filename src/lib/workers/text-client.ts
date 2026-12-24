import { WorkerPool } from "./pool";
import type { TextJobName, TextJobs } from "./text-jobs";

let pool: WorkerPool | null = null;

/** Run one text job in the worker. Aborting stops it, however stuck it is. */
export function runTextJob<K extends TextJobName>(
  job: K,
  text: string,
  options: Parameters<TextJobs[K]>[1],
  signal: AbortSignal,
): Promise<ReturnType<TextJobs[K]>> {
  pool ??= new WorkerPool({
    // Pre-bundled by scripts/build-workers.mjs — see image-client.ts.
    createWorker: () =>
      new Worker(`${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/workers/text.worker.js`, {
        type: "module",
      }),
    maxWorkers: 1,
  });
  return pool.run({ job, text, options }, { signal });
}
