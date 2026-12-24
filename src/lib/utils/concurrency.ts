import { abortError, throwIfAborted } from "./abort";

/**
 * A gate that lets at most `max` tasks run at once and starts the rest in the
 * order they asked. A task cancelled while waiting is rejected straight away
 * and never starts.
 */
export function limitConcurrency(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];

  const release = () => {
    running--;
    waiting.shift()?.();
  };

  return async function run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    throwIfAborted(signal);
    if (running >= max) {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal?.removeEventListener("abort", cancel);
          // Taken here, not after the await, so no newcomer can slip in between.
          running++;
          resolve();
        };
        const cancel = () => {
          waiting.splice(waiting.indexOf(start), 1);
          reject(abortError());
        };
        waiting.push(start);
        signal?.addEventListener("abort", cancel, { once: true });
      });
    } else {
      running++;
    }
    try {
      return await task();
    } finally {
      release();
    }
  };
}
