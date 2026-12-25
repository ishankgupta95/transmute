/** Where pages go on a shared sheet. LEAF MODULE: the page draws the same plan. */

export const PAGES_PER_SHEET = [2, 4, 6, 8, 9, 16] as const;

export interface NupOptions {
  perSheet: number;
  /** Portrait size of the sheet, in points. */
  sheet: { width: number; height: number };
  /** Space around and between pages, in points. */
  gap: number;
  order: "across" | "down";
  border: boolean;
}

export interface NupGrid {
  width: number;
  height: number;
  columns: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
}

/** The turn of the sheet and the grid that show pages of this shape largest. */
export function planNup(page: { width: number; height: number }, options: NupOptions): NupGrid {
  const { perSheet, gap } = options;
  let best: (NupGrid & { scale: number }) | null = null;
  for (const [width, height] of [
    [options.sheet.width, options.sheet.height],
    [options.sheet.height, options.sheet.width],
  ]) {
    for (let columns = 1; columns <= perSheet; columns++) {
      if (perSheet % columns) continue;
      const rows = perSheet / columns;
      const cellWidth = (width - gap * (columns + 1)) / columns;
      const cellHeight = (height - gap * (rows + 1)) / rows;
      const scale = Math.min(cellWidth / page.width, cellHeight / page.height);
      if (scale > 0 && (!best || scale > best.scale + 1e-9)) {
        best = { width, height, columns, rows, cellWidth, cellHeight, scale };
      }
    }
  }
  if (!best) throw new Error("The margins leave no room for the pages. Use smaller ones.");
  return best;
}

/** Bottom-left corner of a page, centred in its cell, and how much it shrinks. */
export function placeOnSheet(
  slot: number,
  page: { width: number; height: number },
  grid: NupGrid,
  { gap, order }: Pick<NupOptions, "gap" | "order">,
): { x: number; y: number; width: number; height: number; scale: number } {
  const column = order === "across" ? slot % grid.columns : Math.floor(slot / grid.rows);
  const row = order === "across" ? Math.floor(slot / grid.columns) : slot % grid.rows;
  const scale = Math.min(grid.cellWidth / page.width, grid.cellHeight / page.height);
  const width = page.width * scale;
  const height = page.height * scale;
  return {
    x: gap + column * (grid.cellWidth + gap) + (grid.cellWidth - width) / 2,
    y: grid.height - (row + 1) * (grid.cellHeight + gap) + (grid.cellHeight - height) / 2,
    width,
    height,
    scale,
  };
}
