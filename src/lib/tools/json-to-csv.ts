/** JSON array of objects → CSV, one row each. */

export interface CsvResult {
  csv: string;
  rows: number;
  cols: number;
  error: string;
}

/** A number kept as the characters it was written with. */
export class ExactNumber {
  constructor(readonly source: string) {}
  toJSON(): unknown {
    // Not in TypeScript's JSON type yet; in every browser that passes the
    // reviver a source, which is what made this object.
    return (JSON as unknown as { rawJSON: (text: string) => unknown }).rawJSON(this.source);
  }
}

/**
 * JSON.parse, except that a number a double cannot hold keeps its digits. A
 * 64-bit id is the ordinary case: 12345678901234567890 would otherwise land in
 * the CSV as 12345678901234567000. The reviver costs several times a plain
 * parse, so it runs only when there is a long enough run of digits to need it.
 */
export function parseExact(text: string): unknown {
  if (!/\d[\d.]{15}/.test(text)) return JSON.parse(text);
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
    const source = context?.source;
    if (typeof value !== "number" || source === undefined || String(value) === source) return value;
    return source.replace(/[eE].*$|\D/g, "").length > 15 ? new ExactNumber(source) : value;
  });
}

/**
 * Flatten nested objects into dot-notation keys (address.city, etc.). A Map,
 * because a key may be called "__proto__". When two paths spell the same name
 * ("a.b" beside a → b), the later one is numbered rather than overwriting.
 */
function flatten(
  obj: Record<string, unknown>,
  prefix = "",
  out: Map<string, unknown> = new Map(),
): Map<string, unknown> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    const nested =
      v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof ExactNumber);
    if (nested && Object.keys(v).length > 0) {
      flatten(v as Record<string, unknown>, key, out);
      continue;
    }
    let name = key;
    for (let n = 2; out.has(name); n++) name = `${key}_${n}`;
    out.set(name, nested ? null : v);
  }
  return out;
}

function escape(val: unknown): string {
  let s: string;
  if (val === null || val === undefined) s = "";
  else if (val instanceof ExactNumber) s = val.source;
  else if (typeof val === "object") s = JSON.stringify(val); // arrays
  else s = String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export interface JsonTable {
  columns: string[];
  rows: Map<string, unknown>[];
}

/** One row per object, one column for every name any of them uses. */
export function jsonToTable(text: string): JsonTable {
  const data = parseExact(text);
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("Input must be a non-empty JSON array");
  }

  const flatRows: Map<string, unknown>[] = [];
  const headers = new Set<string>();
  for (const row of data) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error("Each array element must be an object");
    }
    const flat = flatten(row as Record<string, unknown>);
    flatRows.push(flat);
    for (const key of flat.keys()) headers.add(key);
  }
  return { columns: Array.from(headers), rows: flatRows };
}

function convert(text: string): CsvResult {
  const { columns: cols, rows: flatRows } = jsonToTable(text);
  const lines = [cols.map(escape).join(",")];
  for (const flat of flatRows) {
    // A lone empty value would be a blank line, which readers skip.
    lines.push(cols.map((c) => escape(flat.get(c))).join(",") || '""');
  }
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
