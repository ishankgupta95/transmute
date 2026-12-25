import { describe, expect, it } from "vitest";
import { createLatestRun } from "@/hooks/useLatestRun";

describe("createLatestRun", () => {
  it("lets only the newest run answer", () => {
    const runs = createLatestRun();
    const first = runs.start();
    expect(first()).toBe(true);
    const second = runs.start();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    runs.cancel();
    expect(second()).toBe(false);
  });

  it("lets joined work run side by side until cancelled", () => {
    const runs = createLatestRun();
    const a = runs.join();
    const b = runs.join();
    expect([a(), b()]).toEqual([true, true]);
    runs.cancel();
    expect([a(), b()]).toEqual([false, false]);
  });
});
