import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";

import { CompressVideoUI } from "@/components/tools/CompressVideoUI";

/*
  Bare jsdom has no VideoEncoder / VideoDecoder / AudioEncoder / VideoFrame — the same
  shape as a browser without WebCodecs, which is exactly what the pre-flight
  banner exists for. The supported case stubs all four probes back in.
*/

function stubWebCodecs() {
  vi.stubGlobal("VideoEncoder", function VideoEncoder() {});
  vi.stubGlobal("AudioEncoder", function AudioEncoder() {});
  vi.stubGlobal("VideoFrame", function VideoFrame() {});
  vi.stubGlobal("VideoDecoder", function VideoDecoder() {});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CompressVideoUI — WebCodecs pre-flight", () => {
  it("warns before any upload when the browser can't encode video", () => {
    render(<CompressVideoUI acceptFormats=".mp4" />);

    expect(screen.getByRole("alert")).toHaveTextContent(/WebCodecs/);
  });

  it("keeps the drop zone so the page holds its shape on an unsupported browser", () => {
    const { container } = render(<CompressVideoUI acceptFormats=".mp4" />);

    expect(container.querySelector('input[type="file"]')).not.toBeNull();
  });

  it("renders no banner when the encode APIs are all present", () => {
    stubWebCodecs();
    render(<CompressVideoUI acceptFormats=".mp4" />);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector('input[type="file"]')).not.toBeNull();
  });
});
