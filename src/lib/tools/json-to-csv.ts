/** JSON array of objects → CSV, one row each. */

export interface CsvResult {
  csv: string;
  rows: number;
  cols: number;
  error: string;
}

/** Flatten nested objects into dot-notation keys (address.city, etc.). */
function flatten(
  obj: Record<string, unknown>,
  prefix = "",
  out: Record<string, unknown> = {},
): Record<string, unknown> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      flatten(v as Record<string, unknown>, key, out);
    } else {
      out[key] = v;
    }
  }
  return out;
}

function escape(val: unknown): string {
  let s: string;
  if (val === null || val === undefined) s = "";
  else if (typeof val === "object") s = JSON.stringify(val); // arrays
  else s = String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function convert(text: string): CsvResult {
  const data = JSON.parse(text);
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("Input must be a non-empty JSON array");
  }

  const flatRows: Record<string, unknown>[] = [];
  const headers = new Set<string>();
  for (const row of data) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error("Each array element must be an object");
    }
    const flat = flatten(row as Record<string, unknown>);
    flatRows.push(flat);
    for (const key of Object.keys(flat)) headers.add(key);
  }
  const cols = Array.from(headers);

  const lines = [cols.map(escape).join(",")];
  for (const flat of flatRows) lines.push(cols.map((c) => escape(flat[c])).join(","));
  return { csv: lines.join("\n"), rows: flatRows.length, cols: cols.length, error: "" };
}

/** The second argument exists only so every text job has the same shape. */
export function jsonToCsv(text: string, _options?: null): CsvResult {
  const nothing = { csv: "", rows: 0, cols: 0 };
  if (!text.trim()) return { ...nothing, error: "" };
  try {
    return convert(text);
  } catch (e) {
    return { ...nothing, error: e instanceof Error ? e.message : "Invalid input" };
  }
}
