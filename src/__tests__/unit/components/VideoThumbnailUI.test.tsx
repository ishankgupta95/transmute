import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

/*
  Same dead end as /video-to-images, same reasoning: "Capture frame" is disabled
  until a clip length resolves, so a file this tab cannot open leaves the page's
  only control greyed out. The page has to SAY which of the two things went
  wrong, because they have different remedies — a container with no demuxer is
  fixed by re-containering, and a clip whose length never resolved is not the
  same complaint.
*/

const mockResolveDuration = vi.fn();

/** What the engine says when the page's player cannot answer. */
const mockProbe = vi.fn();

vi.mock("@/lib/tools/video-utils", () => ({
  resolveDuration: (...args: unknown[]) => mockResolveDuration(...args),
}));
vi.mock("@/lib/workers/video-client", async (original) => ({
  ...(await original<typeof import("@/lib/workers/video-client")>()),
  probeVideo: (...args: unknown[]) => mockProbe(...args),
}));

vi.mock("@/components/tools/DropZone", () => ({
  DropZone: ({ onFiles }: { onFiles: (files: File[]) => void }) => (
    <button onClick={() => onFiles([new File([new Uint8Array([1, 2, 3])], "holiday.avi")])}>
      drop
    </button>
  ),
}));

import { VideoThumbnailUI } from "@/components/tools/VideoThumbnailUI";
import { UNREADABLE_VIDEO_MESSAGE, UNSUPPORTED_VIDEO_CODEC_MESSAGE } from "@/lib/utils/webcodecs-support";

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.URL.createObjectURL = vi.fn(() => "blob:video-thumbnail-test");
  globalThis.URL.revokeObjectURL = vi.fn();
  mockResolveDuration.mockResolvedValue(10);
  mockProbe.mockRejectedValue(new Error(UNREADABLE_VIDEO_MESSAGE));
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 360 });
});

async function dropAndFindVideo(): Promise<HTMLVideoElement> {
  fireEvent.click(screen.getByText("drop"));
  return waitFor(() => {
    const el = document.querySelector("video");
    expect(el).not.toBeNull();
    return el as HTMLVideoElement;
  });
}

describe("VideoThumbnailUI — a file the tab cannot open is never a silent dead end", () => {
  it("names the container as the problem when the element refuses the file", async () => {
    render(<VideoThumbnailUI />);
    const video = await dropAndFindVideo();

    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.error(video);

    expect(await screen.findByRole("alert")).toHaveTextContent(UNREADABLE_VIDEO_MESSAGE);
    expect(screen.getByRole("button", { name: "Capture frame" })).toBeDisabled();
  });

  it("names the codec when only the sound plays", async () => {
    // Chrome opens an HEVC clip it cannot show as sound with no picture.
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 0 });
    mockProbe.mockRejectedValue(new Error(UNSUPPORTED_VIDEO_CODEC_MESSAGE));
    render(<VideoThumbnailUI />);
    fireEvent.loadedMetadata(await dropAndFindVideo());
    expect(await screen.findByRole("alert")).toHaveTextContent(UNSUPPORTED_VIDEO_CODEC_MESSAGE);
  });

  it("asks the engine when the player has no length, and goes ahead with its answer", async () => {
    mockResolveDuration.mockResolvedValue(Number.POSITIVE_INFINITY);
    mockProbe.mockResolvedValue({ durationSeconds: 7, width: 640, height: 360 });
    render(<VideoThumbnailUI />);
    fireEvent.loadedMetadata(await dropAndFindVideo());
    await waitFor(() => expect(screen.getByRole("button", { name: "Capture frame" })).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing once a real duration lands, and enables the capture", async () => {
    render(<VideoThumbnailUI />);
    const video = await dropAndFindVideo();

    fireEvent.loadedMetadata(video);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Capture frame" })).toBeEnabled(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
