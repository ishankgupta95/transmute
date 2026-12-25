/**
 * Several pictures in one. `planCollage` decides where each goes and is pure;
 * the page's preview and the saved file are drawn from the same plan.
 */
import type { ProcessedResult, ProcessingContext } from "@/hooks/useFileProcessor";
import { throwIfAborted } from "@/lib/utils/abort";
import { assertDrawable } from "./image-edit-core";

export type CollageLayout = "row" | "column" | "grid";
export type CollageFormat = "jpeg" | "png" | "webp";

export interface CollageOptions {
  layout: CollageLayout;
  /** Grid only. */
  columns: number;
  /** Pixels between pictures. */
  gap: number;
  /** Whether the gap also runs around the outside. */
  edge: boolean;
  /** `#rrggbb`, or null for see-through (not in JPG). */
  background: string | null;
  /** The longest side of the result, in pixels. */
  maxSide: number;
}

interface Size {
  width: number;
  height: number;
}
export interface Placement {
  x: number;
  y: number;
  width: number;
  height: number;
  /** The part of the source to draw. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}
export interface CollagePlan extends Size {
  places: Placement[];
}

const whole = (s: Size) => ({ sx: 0, sy: 0, sw: s.width, sh: s.height });

/**
 * A row gives every picture one height and a column one width, so nothing is
 * cut. A grid needs equal cells, so there a picture is cut to its cell.
 */
export function planCollage(sizes: readonly Size[], options: CollageOptions): CollagePlan {
  const { layout, maxSide } = options;
  const count = sizes.length;
  if (count === 0) return { width: 0, height: 0, places: [] };
  const lines = layout === "grid" ? Math.min(options.columns, count) : 1;

  // Natural size first: nothing is enlarged past the biggest picture.
  let natural: Size;
  let gapsAcross: number;
  let gapsDown: number;
  const edge = options.edge ? 2 : 0;
  if (layout === "row") {
    const height = Math.max(...sizes.map((s) => s.height));
    natural = { height, width: sizes.reduce((n, s) => n + (s.width * height) / s.height, 0) };
    gapsAcross = count - 1 + edge;
    gapsDown = edge;
  } else if (layout === "column") {
    const width = Math.max(...sizes.map((s) => s.width));
    natural = { width, height: sizes.reduce((n, s) => n + (s.height * width) / s.width, 0) };
    gapsAcross = edge;
    gapsDown = count - 1 + edge;
  } else {
    const rows = Math.ceil(count / lines);
    // The middle shape of the set, so one odd picture does not decide the grid.
    const shapes = sizes.map((s) => s.width / s.height).sort((a, b) => a - b);
    const shape = shapes[Math.floor(count / 2)];
    const cell = Math.max(...sizes.map((s) => Math.min(s.width, s.height * shape)));
    natural = { width: cell * lines, height: (cell / shape) * rows };
    gapsAcross = lines - 1 + edge;
    gapsDown = rows - 1 + edge;
  }

  // The gap is in pixels of the result, so only the pictures are scaled.
  const { gap } = options;
  const scale = Math.min(
    1,
    (maxSide - gapsAcross * gap) / natural.width,
    (maxSide - gapsDown * gap) / natural.height,
  );
  if (!(scale > 0)) throw new Error("The gaps leave no room for the pictures. Use a smaller gap or a larger size.");

  const from = options.edge ? gap : 0;
  const places: Placement[] = [];
  // Edges are rounded, never widths, so no hairline opens between neighbours.
  const between = (start: number, end: number) => {
    const a = Math.round(start);
    return [a, Math.max(1, Math.round(end) - a)] as const;
  };
  if (layout === "grid") {
    const rows = Math.ceil(count / lines);
    const cellWidth = (natural.width * scale) / lines;
    const cellHeight = (natural.height * scale) / rows;
    sizes.forEach((s, i) => {
      const [x, width] = between(...span(from + (i % lines) * (cellWidth + gap), cellWidth));
      const [y, height] = between(...span(from + Math.floor(i / lines) * (cellHeight + gap), cellHeight));
      const fill = Math.max(width / s.width, height / s.height);
      const sw = width / fill;
      const sh = height / fill;
      places.push({ x, y, width, height, sx: (s.width - sw) / 2, sy: (s.height - sh) / 2, sw, sh });
    });
  } else {
    let at = from;
    for (const s of sizes) {
      if (layout === "row") {
        const across = (natural.height * scale * s.width) / s.height;
        const [x, width] = between(...span(at, across));
        const [y, height] = between(...span(from, natural.height * scale));
        places.push({ x, y, width, height, ...whole(s) });
        at += across + gap;
      } else {
        const down = (natural.width * scale * s.height) / s.width;
        const [y, height] = between(...span(at, down));
        const [x, width] = between(...span(from, natural.width * scale));
        places.push({ x, y, width, height, ...whole(s) });
        at += down + gap;
      }
    }
  }
  const outer = options.edge ? gap : 0;
  return {
    width: Math.max(...places.map((p) => p.x + p.width)) + outer,
    height: Math.max(...places.map((p) => p.y + p.height)) + outer,
    places,
  };
}

const span = (start: number, length: number) => [start, start + length] as const;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Draw the plan `scale` times its size: 1 to save, less for the preview. */
export function drawCollage(
  ctx: Ctx,
  images: readonly CanvasImageSource[],
  plan: CollagePlan,
  background: string | null,
  scale = 1,
): void {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, plan.width, plan.height);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, plan.width, plan.height);
  }
  ctx.imageSmoothingQuality = "high";
  plan.places.forEach((p, i) => {
    if (images[i]) ctx.drawImage(images[i], p.sx, p.sy, p.sw, p.sh, p.x, p.y, p.width, p.height);
  });
}

export interface CollageInput extends Size {
  file: File;
}

/** The picture as the page and the collage see it: turned upright, any format. */
export async function openPicture(file: File): Promise<ImageBitmap> {
  const [{ rasteriseSvg, toDecodableBlob }, { isSvg }] = await Promise.all([
    import("./image-source"),
    import("@/lib/workers/raster-client"),
  ]);
  // createImageBitmap refuses a drawing, so an SVG is drawn to pixels first.
  return isSvg(file) ? rasteriseSvg(file) : createImageBitmap(await toDecodableBlob(file));
}

export async function makeCollage(
  inputs: readonly CollageInput[],
  options: CollageOptions & { format: CollageFormat; quality: number },
  ctx: ProcessingContext = {},
): Promise<ProcessedResult> {
  const plan = planCollage(inputs, options);
  assertDrawable(plan.width, plan.height);
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser could not make a picture this large.");
  // JPG has no see-through, and an empty canvas would come out black.
  const background = options.background ?? (options.format === "jpeg" ? "#ffffff" : null);
  drawCollage(context, [], { ...plan, places: [] }, background);
  context.imageSmoothingQuality = "high";

  // One full-size picture in memory at a time.
  for (const [i, input] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    const bitmap = await openPicture(input.file);
    const p = plan.places[i];
    context.drawImage(bitmap, p.sx, p.sy, p.sw, p.sh, p.x, p.y, p.width, p.height);
    bitmap.close();
    ctx.onProgress?.(((i + 1) / inputs.length) * 90);
  }
  const type = `image/${options.format}`;
  const blob = await canvas.convertToBlob({ type, quality: options.quality });
  if (blob.type !== type) throw new Error("Your browser cannot save this picture format.");
  throwIfAborted(ctx.signal);
  return {
    blob,
    fileName: `combined.${options.format === "jpeg" ? "jpg" : options.format}`,
    originalSize: inputs.reduce((n, i) => n + i.file.size, 0),
    newSize: blob.size,
  };
}
