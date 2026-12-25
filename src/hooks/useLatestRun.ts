import { useState } from "react";

/**
 * Tells a slow run whether anyone still wants its answer.
 *
 * `start()` returns a check that turns false as soon as a newer run starts or
 * `cancel()` is called. Without it, a file abandoned with "Start over" finishes
 * later and its result is offered under the next file's name.
 */
export interface LatestRun {
  start: () => () => boolean;
  /** The same check without taking over: several can be wanted at once. */
  join: () => () => boolean;
  cancel: () => void;
}

export function createLatestRun(): LatestRun {
  let current = 0;
  return {
    start: () => {
      const id = ++current;
      return () => current === id;
    },
    join: () => {
      const id = current;
      return () => current === id;
    },
    cancel: () => {
      current++;
    },
  };
}

export function useLatestRun(): LatestRun {
  return useState(createLatestRun)[0];
}
