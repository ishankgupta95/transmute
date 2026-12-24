import { describe, expect, it, vi } from "vitest";
import { limitConcurrency } from "@/lib/utils/concurrency";
import { isAbortError } from "@/lib/utils/abort";

/** A task that ends only when told to. */
function held() {
  let finish!: () => void;
  let fail!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => ((finish = res), (fail = rej)));
  const start = vi.fn(() => promise);
  return { start, finish, fail };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("limitConcurrency", () => {
  it("runs at most the limit, and the rest in order as places free up", async () => {
    const run = limitConcurrency(2);
    const tasks = [held(), held(), held(), held()];
    const all = tasks.map((t) => run(t.start));
    await settle();
    expect(tasks.map((t) => t.start.mock.calls.length)).toEqual([1, 1, 0, 0]);
    tasks[1].finish();
    await settle();
    expect(tasks.map((t) => t.start.mock.calls.length)).toEqual([1, 1, 1, 0]);
    tasks[0].finish();
    tasks[2].finish();
    tasks[3].finish();
    await Promise.all(all);
    expect(tasks[3].start).toHaveBeenCalledTimes(1);
  });

  it("gives the place back when a task fails", async () => {
    const run = limitConcurrency(1);
    const [bad, next] = [held(), held()];
    const first = run(bad.start);
    const second = run(next.start);
    bad.fail(new Error("broken file"));
    await expect(first).rejects.toThrow("broken file");
    await settle();
    expect(next.start).toHaveBeenCalled();
    next.finish();
    await second;
  });

  it("drops a waiting task as soon as it is cancelled, without using up a place", async () => {
    const run = limitConcurrency(1);
    const [busy, cancelled, after] = [held(), held(), held()];
    const controller = new AbortController();
    const first = run(busy.start);
    const second = run(cancelled.start, controller.signal);
    const third = run(after.start);
    controller.abort();
    expect(isAbortError(await second.catch((e) => e))).toBe(true);
    busy.finish();
    await first;
    await settle();
    expect(cancelled.start).not.toHaveBeenCalled();
    expect(after.start).toHaveBeenCalledTimes(1);
    after.finish();
    await third;
  });

  it("does not start a task that was cancelled before it asked", async () => {
    const task = held();
    const error = await limitConcurrency(1)(task.start, AbortSignal.abort()).catch((e) => e);
    expect(isAbortError(error)).toBe(true);
    expect(task.start).not.toHaveBeenCalled();
  });
});
