import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runTextJob } = vi.hoisted(() => ({ runTextJob: vi.fn() }));
vi.mock("@/lib/workers/text-client", () => ({ runTextJob }));

import { useTextJob } from "@/hooks/useTextJob";
import { rewriteJson } from "@/lib/tools/json-format";

const MINIFY = { mode: "minify" } as const;
const FORMAT = { mode: "format" } as const;
const big = (n: number) => JSON.stringify("x".repeat(n));

interface Call {
  text: string;
  signal: AbortSignal;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}
let calls: Call[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal("Worker", class {});
  runTextJob.mockImplementation(
    (_job: string, text: string, _options: unknown, signal: AbortSignal) =>
      new Promise((resolve, reject) => calls.push({ text, signal, resolve, reject })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const render = (text: string, options: { mode: "format" | "minify" } = MINIFY) =>
  renderHook((p) => useTextJob("rewriteJson", rewriteJson, p.text, p.options, 100), {
    initialProps: { text, options },
  });

describe("useTextJob", () => {
  it("answers a small input at once, without a worker", () => {
    const { result } = render("[1, 2]");
    expect(result.current).toEqual({
      value: { output: "[1,2]", error: "" },
      working: false,
      error: null,
    });
    expect(calls).toHaveLength(0);
  });

  it("sends a large input to the worker and says it is working", async () => {
    const { result } = render(big(200));
    expect(result.current).toMatchObject({ value: null, working: true });
    await act(async () => calls[0].resolve({ output: "done", error: "" }));
    expect(result.current).toMatchObject({ value: { output: "done" }, working: false });
  });

  it("cancels the older run and never shows its answer under newer text", async () => {
    const { result, rerender } = render(big(200));
    rerender({ text: big(300), options: MINIFY });
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => calls[0].resolve({ output: "stale", error: "" }));
    expect(result.current).toMatchObject({ value: null, working: true });
    await act(async () => calls[1].resolve({ output: "fresh", error: "" }));
    expect(result.current.value).toMatchObject({ output: "fresh" });
  });

  it("drops the previous answer as soon as an option changes", async () => {
    const text = big(200);
    const { result, rerender } = render(text);
    await act(async () => calls[0].resolve({ output: "minified", error: "" }));
    rerender({ text, options: FORMAT });
    expect(result.current).toMatchObject({ value: null, working: true });
  });

  it("reports a worker that failed", async () => {
    const { result } = render(big(200));
    await act(async () => calls[0].reject(new Error("Worker crashed")));
    expect(result.current).toEqual({ value: null, working: false, error: "Worker crashed" });
  });

  it("works on the page where there are no workers", () => {
    vi.stubGlobal("Worker", undefined);
    expect(render(big(200)).result.current.working).toBe(false);
  });
});
