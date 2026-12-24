import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock analytics before importing download
vi.mock("@/lib/utils/analytics", () => ({
  trackEvent: vi.fn(),
}));

import { downloadFilesAsZip, triggerDownload } from "@/lib/utils/download";
import { trackEvent } from "@/lib/utils/analytics";

const mockTrackEvent = vi.mocked(trackEvent);

describe("triggerDownload", () => {
  let mockClick: ReturnType<typeof vi.fn>;
  let mockCreateObjectURL: ReturnType<typeof vi.fn>;
  let mockRevokeObjectURL: ReturnType<typeof vi.fn>;
  let appendChildSpy: ReturnType<typeof vi.spyOn>;
  let removeChildSpy: ReturnType<typeof vi.spyOn>;
  let createdAnchor: HTMLAnchorElement;

  beforeEach(() => {
    vi.useFakeTimers();
    mockClick = vi.fn();
    mockCreateObjectURL = vi.fn().mockReturnValue("blob:http://localhost/fake-url");
    mockRevokeObjectURL = vi.fn();
    mockTrackEvent.mockClear();

    URL.createObjectURL = mockCreateObjectURL as typeof URL.createObjectURL;
    URL.revokeObjectURL = mockRevokeObjectURL as typeof URL.revokeObjectURL;

    // Spy on document.createElement to capture the anchor element
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tag, options);
      if (tag === "a") {
        createdAnchor = el as HTMLAnchorElement;
        createdAnchor.click = mockClick as typeof createdAnchor.click;
      }
      return el;
    });

    appendChildSpy = vi.spyOn(document.body, "appendChild");
    removeChildSpy = vi.spyOn(document.body, "removeChild");
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("creates an object URL from the blob", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "test.txt");

    expect(mockCreateObjectURL).toHaveBeenCalledWith(blob);
  });

  it("sets the href and download attributes on the anchor", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "output.png");

    expect(createdAnchor.href).toContain("blob:");
    expect(createdAnchor.download).toBe("output.png");
  });

  it("appends the anchor to document.body and then removes it (deferred)", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "test.txt");

    expect(appendChildSpy).toHaveBeenCalledWith(createdAnchor);
    // Cleanup is deferred to a later tick so the download isn't cancelled.
    expect(removeChildSpy).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(removeChildSpy).toHaveBeenCalledWith(createdAnchor);
  });

  it("triggers a click on the anchor element", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "test.txt");

    expect(mockClick).toHaveBeenCalledTimes(1);
  });

  it("revokes the object URL after download (deferred)", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "test.txt");

    // Revoke is deferred — revoking synchronously can cancel the download.
    expect(mockRevokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(mockRevokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/fake-url");
  });

  it("sends analytics event with file extension and size", () => {
    const content = "x".repeat(2048);
    const blob = new Blob([content], { type: "text/plain" });
    triggerDownload(blob, "report.pdf");

    expect(mockTrackEvent).toHaveBeenCalledWith({
      action: "file_downloaded",
      category: "conversion",
      label: "pdf",
      value: Math.round(blob.size / 1024),
    });
  });

  it("handles filename with no extension", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "noext");

    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "noext",
      }),
    );
  });

  it("extracts lowercase extension from filename", () => {
    const blob = new Blob(["test"], { type: "text/plain" });
    triggerDownload(blob, "Photo.JPG");

    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "jpg",
      }),
    );
  });
});

describe("downloadFilesAsZip", () => {
  /** Save `files`, and read back what landed in the archive. */
  async function saved(files: { name: string; body: string }[]): Promise<[string, string][]> {
    const blobs: Blob[] = [];
    URL.createObjectURL = ((b: Blob) => (blobs.push(b), "blob:x")) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await downloadFilesAsZip(
      files.map((f) => ({ name: f.name, blob: new Blob([f.body]) })),
      "out.zip",
    );
    expect(blobs).toHaveLength(1);
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blobs[0]);
    });
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(bytes);
    return Promise.all(
      Object.values(zip.files)
        .filter((f) => !f.dir)
        .map(async (f): Promise<[string, string]> => [f.name, await f.async("string")]),
    );
  }

  afterEach(() => vi.restoreAllMocks());

  it("keeps every file when results share a name", async () => {
    expect(
      await saved([
        { name: "IMG_1.webp", body: "from heic" },
        { name: "IMG_1.webp", body: "from jpg" },
        { name: "IMG_2.webp", body: "other" },
        { name: "IMG_1.webp", body: "from another folder" },
      ]),
    ).toEqual([
      ["IMG_1.webp", "from heic"],
      ["IMG_1 (2).webp", "from jpg"],
      ["IMG_2.webp", "other"],
      ["IMG_1 (3).webp", "from another folder"],
    ]);
  });

  it("leaves names that do not clash alone", async () => {
    expect(await saved([{ name: "a.txt", body: "1" }, { name: "b/a.txt", body: "2" }])).toEqual([
      ["a.txt", "1"],
      ["b/a.txt", "2"],
    ]);
  });
});
