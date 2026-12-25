/**
 * CSV → JSON objects, keeping every cell.
 *
 * An object can hold one value per name, so a repeated header or a row longer
 * than the header has nowhere to go unless it is given a name of its own. Both
 * are named here, and `notes` says so — losing a column silently is the one
 * thing a converter must not do.
 */

export type CsvDelimiter = "," | ";" | "\t" | "|";

export const DELIMITER_NAMES: Record<CsvDelimiter, string> = {
  ",": "Comma",
  ";": "Semicolon",
  "\t": "Tab",
  "|": "Pipe",
};

export interface CsvJsonResult {
  readonly json: string;
  readonly rows: number;
  readonly cols: number;
  readonly delimiter: CsvDelimiter;
  readonly notes: string[];
}

/**
 * Single-pass parser. Tracks quote state across the whole string so quoted
 * fields containing separators or newlines parse correctly, and normalises
 * CRLF / CR / LF line endings (Excel/Windows exports use \r\n).
 */
export function parseRows(text: string, delimiter: CsvDelimiter, maxRows = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;
  // A quote opens a quoted value only as its first character. Anywhere else it
  // is data (5" pipe); reading it as an opener swallows the rest of the file.
  let atStart = true;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"' && atStart) {
      inQuotes = true;
      atStart = false;
    } else if (ch === delimiter) {
      row.push(cur);
      cur = "";
      atStart = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++; // CRLF
      row.push(cur);
      cur = "";
      rows.push(row);
      row = [];
      atStart = true;
    } else {
      cur += ch;
      atStart = false;
    }
  }
  if (rows.length < maxRows && (cur !== "" || row.length > 0)) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}

/** Rows looked at when guessing the separator. */
const SAMPLE_ROWS = 50;

/**
 * Guess the separator: the one that splits the most rows into as many cells as
 * the header, then the one that makes more columns. The order below settles a
 * tie — a tab is almost never part of a value, a comma often is, but comma is
 * also by far the most common separator.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  let best: { delimiter: CsvDelimiter; agree: number; columns: number } | null = null;
  for (const delimiter of ["\t", ",", ";", "|"] as const) {
    const [header, ...body] = parseRows(text, delimiter, SAMPLE_ROWS);
    if (!header || header.length < 2) continue;
    const agree =
      body.length === 0 ? 1 : body.filter((r) => r.length === header.length).length / body.length;
    if (
      !best ||
      agree > best.agree ||
      (agree === best.agree && header.length > best.columns)
    ) {
      best = { delimiter, agree, columns: header.length };
    }
  }
  return best?.delimiter ?? ",";
}

function lastFilled(row: readonly string[]): number {
  let n = row.length;
  while (n > 0 && row[n - 1] === "") n--;
  return n;
}

function quoteList(names: readonly string[]): string {
  const shown = names.slice(0, 5).map((n) => `“${n}”`);
  const rest = names.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}

export function csvToJson(input: string, separator: CsvDelimiter | "auto" = "auto"): CsvJsonResult {
  const text = input.replace(/^\uFEFF/, "");
  const delimiter = separator === "auto" ? detectDelimiter(text) : separator;
  const [header, ...body] = parseRows(text, delimiter);
  if (!header || body.length === 0) {
    throw new Error("CSV must have a header row and at least one data row");
  }

  // A trailing separator makes an empty extra cell, which is not data.
  const width = body.reduce((w, r) => Math.max(w, lastFilled(r)), header.length);

  const taken = new Set(header);
  const unique = (wanted: string, from: number): string => {
    let n = from;
    while (taken.has(`${wanted}_${n}`)) n++;
    const name = `${wanted}_${n}`;
    taken.add(name);
    return name;
  };

  const repeated: string[] = [];
  const unnamed: string[] = [];
  const beyond: string[] = [];
  const seen = new Set<string>();
  const keys = Array.from({ length: width }, (_, i) => {
    const name = header[i];
    if (name === undefined || name === "") {
      const made = unique("column", i + 1);
      (name === undefined ? beyond : unnamed).push(made);
      return made;
    }
    if (!seen.has(name)) {
      seen.add(name);
      return name;
    }
    const made = unique(name, 2);
    repeated.push(made);
    return made;
  });

  const notes: string[] = [];
  if (repeated.length > 0) {
    notes.push(
      `Some column names appear more than once. The repeats were renamed ${quoteList(repeated)} so no values are lost.`,
    );
  }
  if (unnamed.length > 0) {
    notes.push(`Columns without a name in the header were called ${quoteList(unnamed)}.`);
  }
  if (beyond.length > 0) {
    const long = body.filter((r) => lastFilled(r) > header.length).length;
    notes.push(
      `${long === 1 ? "1 row has" : `${long} rows have`} more values than the header has names. The extra values are under ${quoteList(beyond)}.`,
    );
  }

  // fromEntries, not assignment: a column called "__proto__" is data too.
  const data = body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ""])));
  return {
    json: JSON.stringify(data, null, 2),
    rows: data.length,
    cols: keys.length,
    delimiter,
    notes,
  };
}

export interface CsvJsonRun {
  result: CsvJsonResult | null;
  error: string;
}

export function tryCsvToJson(
  text: string,
  { separator }: { separator: CsvDelimiter | "auto" },
): CsvJsonRun {
  if (!text.trim()) return { result: null, error: "" };
  try {
    return { result: csvToJson(text, separator), error: "" };
  } catch (e) {
    return { result: null, error: e instanceof Error ? e.message : "Invalid CSV" };
  }
}
