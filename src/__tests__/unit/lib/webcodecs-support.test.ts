import { describe, it, expect, vi, afterEach } from "vitest";

import { isWebCodecsEncodeSupported } from "@/lib/utils/webcodecs-support";

/*
  jsdom ships none of the four probes, which makes it a faithful stand-in for
  a browser without WebCodecs — each case adds back exactly the pieces it
  wants present.
*/

const APIS = ["VideoEncoder", "VideoDecoder", "AudioEncoder", "VideoFrame"];

function stub(names: string[]) {
  for (const name of names) vi.stubGlobal(name, function Stub() {});
}

afterEach(() => vi.unstubAllGlobals());

describe("isWebCodecsEncodeSupported", () => {
  it("returns false in bare jsdom (no WebCodecs at all)", () => {
    expect(isWebCodecsEncodeSupported()).toBe(false);
  });

  it("returns true when all four are there", () => {
    stub(APIS);
    expect(isWebCodecsEncodeSupported()).toBe(true);
  });

  it.each(APIS)("returns false when only %s is missing", (missing) => {
    stub(APIS.filter((name) => name !== missing));
    expect(isWebCodecsEncodeSupported()).toBe(false);
  });
});
