import { describe, it, expect } from "vitest";

import {
  resolveDuration,
  assertWebCodecsSupported,
} from "@/lib/tools/video-utils";

describe("assertWebCodecsSupported", () => {
  it("throws a message that names WebCodecs in an environment without the encode APIs", () => {
    // Bare jsdom has no VideoEncoder / AudioEncoder / VideoFrame —
    // exactly the browser this guard exists for.
    expect(() => assertWebCodecsSupported()).toThrow(/WebCodecs/);
  });
});

/**
 * The regression this guards: a MediaRecorder WebM written with a timeslice
 * (Transmute's own /screen-recorder does `recorder.start(1000)`) declares no
 * Duration, so the element reports Infinity. Every consumer treated that as
 * "unreadable" and either rejected the file or produced an empty output.
 */
describe("resolveDuration", () => {
  function videoWithDuration(duration: number) {
    const video = document.createElement("video");
    let current = duration;
    Object.defineProperty(video, "duration", {
      get: () => current,
      configurable: true,
    });
    // jsdom's currentTime setter does not seek; record it and let the test
    // stand in for the demuxer resolving the real value.
    const seeks: number[] = [];
    Object.defineProperty(video, "currentTime", {
      get: () => seeks.at(-1) ?? 0,
      set: (v: number) => { seeks.push(v); },
      configurable: true,
    });
    return {
      video,
      seeks,
      resolveTo(value: number) {
        current = value;
        video.dispatchEvent(new Event("durationchange"));
      },
    };
  }

  it("returns a declared duration without seeking", async () => {
    const { video, seeks } = videoWithDuration(12.5);

    await expect(resolveDuration(video)).resolves.toBe(12.5);
    expect(seeks).toHaveLength(0);
  });

  it("probes past the end when the duration is Infinity", async () => {
    const probe = videoWithDuration(Infinity);

    const promise = resolveDuration(probe.video);
    // The probe seek is what makes the demuxer walk the clusters.
    expect(probe.seeks[0]).toBeGreaterThan(1e50);

    probe.resolveTo(3.958);
    await expect(promise).resolves.toBe(3.958);
  });

  it("rewinds to the start once the duration is known", async () => {
    const probe = videoWithDuration(Infinity);

    const promise = resolveDuration(probe.video);
    probe.resolveTo(4);
    await promise;

    expect(probe.seeks.at(-1)).toBe(0);
  });

  it("ignores a durationchange that is still not usable", async () => {
    const probe = videoWithDuration(Infinity);

    const promise = resolveDuration(probe.video, 50);
    probe.video.dispatchEvent(new Event("durationchange")); // still Infinity
    probe.resolveTo(2);

    await expect(promise).resolves.toBe(2);
  });

  it("gives up after the timeout and reports what the element says", async () => {
    const probe = videoWithDuration(Infinity);

    // The caller's own guard turns this into the real "unreadable" error.
    await expect(resolveDuration(probe.video, 10)).resolves.toBe(Infinity);
  });

  it("treats a zero duration as unresolved and probes", async () => {
    const probe = videoWithDuration(0);

    const promise = resolveDuration(probe.video);
    expect(probe.seeks[0]).toBeGreaterThan(1e50);
    probe.resolveTo(7);

    await expect(promise).resolves.toBe(7);
  });
});
