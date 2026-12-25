import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  A run the user has moved on from must not land on what they are looking at
  now. Each case holds the first run open, does the thing that makes it out of
  date, then lets it finish.
*/

type Held<T> = { args: unknown[]; resolve: (value: T) => void };
const { held, hold } = vi.hoisted(() => {
  const held: Record<string, Held<never>[]> = {};
  const hold =
    (name: string) =>
    (...args: unknown[]) =>
      new Promise<never>((resolve) => (held[name] ??= []).push({ args, resolve }));
  return { held, hold };
});

vi.mock("@/lib/tools/pdf-engine", () => ({
  compressPdf: hold("compressPdf"),
  rotatePdfPages: hold("rotatePdfPages"),
  mergePdfs: hold("mergePdfs"),
  getPageCount: async () => 3,
  loadPdfjsDocument: async () => {
    throw new Error("no thumbnails here");
  },
  renderPageFromDoc: vi.fn(),
}));
vi.mock("@/lib/tools/color-palette", () => ({ extractColorPalette: hold("palette") }));
vi.mock("@/lib/tools/bcrypt", async (original) => ({
  ...(await original<object>()),
  hashPassword: hold("hash"),
}));

let next: File;
vi.mock("@/components/tools/DropZone", () => ({
  DropZone: ({ onFiles }: { onFiles: (files: File[]) => void }) => (
    <button onClick={() => onFiles([next])}>drop</button>
  ),
}));

import { BcryptGeneratorUI } from "@/components/tools/BcryptGeneratorUI";
import { ColorPaletteUI } from "@/components/tools/ColorPaletteUI";
import { CompressPdfUI } from "@/components/tools/CompressPdfUI";
import { RotatePdfUI } from "@/components/tools/RotatePdfUI";

function fakeFile(name: string, size: number): File {
  const file = new File([new Uint8Array(size)], name);
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(new ArrayBuffer(size)),
  });
  return file;
}

const settle = (name: string, index: number, value: unknown) =>
  act(async () => held[name][index].resolve(value as never));

const drop = (file: File) => {
  next = file;
  fireEvent.click(screen.getByText("drop"));
};

// The whole suite runs beside this one; a second is not always enough.
configure({ asyncUtilTimeout: 5_000 });

beforeEach(() => {
  for (const key of Object.keys(held)) delete held[key];
});

describe("out-of-date runs", () => {
  it("compress-pdf: an abandoned file's result is not offered under the next file", async () => {
    render(<CompressPdfUI />);
    drop(fakeFile("first.pdf", 1000));
    await waitFor(() => expect(held.compressPdf).toHaveLength(1));
    fireEvent.click(screen.getByText("Start over"));
    drop(fakeFile("second.pdf", 2000));
    await waitFor(() => expect(held.compressPdf).toHaveLength(2));

    await settle("compressPdf", 0, new Uint8Array(10));
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();

    await settle("compressPdf", 1, new Uint8Array(500));
    expect(screen.getByRole("button", { name: /download/i })).toBeTruthy();
  });

  it("color-palette: a slow first palette does not replace the next file's", async () => {
    render(<ColorPaletteUI acceptFormats=".png" />);
    drop(fakeFile("first.png", 10));
    fireEvent.click(screen.getByText("Start over"));
    drop(fakeFile("second.png", 10));
    const color = (hex: string) => [{ hex, rgb: { r: 1, g: 2, b: 3 }, percentage: 100 }];

    await settle("palette", 1, color("#222222"));
    await settle("palette", 0, color("#111111"));
    expect(document.body.textContent).toMatch(/#222222/i);
    expect(document.body.textContent).not.toMatch(/#111111/i);
  });

  it("rotate-pdf: changing the angle mid-run drops the run", async () => {
    render(<RotatePdfUI />);
    drop(fakeFile("doc.pdf", 100));
    fireEvent.click(await screen.findByRole("button", { name: /^rotate/i }));
    await waitFor(() => expect(held.rotatePdfPages).toHaveLength(1));
    fireEvent.click(screen.getByText("180°"));

    await settle("rotatePdfPages", 0, new Uint8Array(10));
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  });

  it("bcrypt: a hash never appears under a password it was not made from", async () => {
    render(<BcryptGeneratorUI />);
    const field = screen.getByLabelText(/^password/i);
    fireEvent.change(field, { target: { value: "one" } });
    fireEvent.click(screen.getByRole("button", { name: /generate hash/i }));
    await waitFor(() => expect(held.hash).toHaveLength(1));
    fireEvent.change(field, { target: { value: "two" } });

    await settle("hash", 0, { hash: "$2b$10$madefromone", cost: 10, elapsedMs: 1 });
    expect(document.body.textContent).not.toContain("madefromone");
  });
});
