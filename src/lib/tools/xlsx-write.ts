import { detectDelimiter, parseRows, type CsvDelimiter } from "./csv-to-json";
import { ExactNumber, jsonToTable } from "./json-to-csv";

/**
 * CSV or JSON → the parts of an Excel workbook.
 *
 * Runs in the text worker; `xlsx-zip.ts` puts the parts together on the page.
 * They are apart so the worker does not carry a ZIP library it never calls.
 * What a value becomes is decided here, and the rule is that opening the file
 * must never show something other than what was in the source. So a value turns
 * into a number only if Excel would write that number back the same way: 007,
 * +44…, 1E5 and 16-digit card numbers stay text.
 */

export interface SheetOptions {
  from: "csv" | "json";
  separator: CsvDelimiter | "auto";
  /** Off keeps every value as text. */
  typed: boolean;
}

export interface SheetParts {
  sheets: string[];
  rows: number;
  cols: number;
  /** The first rows as text, for the page. */
  preview: string[][];
  notes: string[];
  error: string;
}

/** Excel's own limits. */
export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;
export const MAX_CELL = 32_767;
const PREVIEW_ROWS = 50;
const PREVIEW_COLS = 30;

/** Styles in `STYLES`, by position. */
const HEADER = 1;
const DATE = 2;
const DATE_TIME = 3;

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Characters XML can't hold are written the way Excel writes them. */
export function xmlText(text: string): string {
  return text
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000d\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
      (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    )
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

export function asNumber(text: string): string | null {
  if (!NUMBER.test(text) || text === "-0") return null;
  return text.replace(/\D/g, "").replace(/^0+/, "").length <= 15 ? text : null;
}

/** Days since Excel's day zero, or null for a date it can't hold. */
export function asDateSerial(text: string): { serial: number; time: boolean } | null {
  const m = ISO_DATE.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map((p) => Number(p ?? 0));
  const at = Date.UTC(year, month - 1, day, hour, minute, second);
  const real = new Date(at);
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  // Excel believes 1900 was a leap year, so only later dates line up.
  if (at < Date.UTC(1900, 2, 1) || year > 9999) return null;
  return { serial: at / 86_400_000 + 25_569, time: m[4] !== undefined };
}

interface Notes {
  cut: number;
}

function cell(ref: string, value: unknown, typed: boolean, style: number, notes: Notes): string {
  if (value === null || value === undefined || value === "") return "";
  const s = style ? ` s="${style}"` : "";
  if (typed && typeof value === "boolean") return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
  if (typed && typeof value === "number") return `<c r="${ref}"${s}><v>${value}</v></c>`;
  let text =
    value instanceof ExactNumber
      ? value.source
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  if (typed && style !== HEADER && typeof value === "string") {
    const date = asDateSerial(text);
    if (date) return `<c r="${ref}" s="${date.time ? DATE_TIME : DATE}"><v>${date.serial}</v></c>`;
  }
  if (text.length > MAX_CELL) {
    text = text.slice(0, MAX_CELL);
    notes.cut++;
  }
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;
}

function sheetXml(
  header: readonly string[],
  rows: Iterable<readonly unknown[]>,
  widths: readonly number[],
  typed: boolean,
  notes: Notes,
): string {
  const names = header.map((_, i) => columnName(i));
  const line = (values: readonly unknown[], number: number, style: number) =>
    `<row r="${number}">${values.map((v, i) => cell(names[i] + number, v, typed, style, notes)).join("")}</row>`;
  const out = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    // The names stay in view while the rows scroll.
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`,
    "<sheetData>",
    line(header, 1, HEADER),
  ];
  let number = 1;
  for (const row of rows) out.push(line(row, ++number, 0));
  out.push("</sheetData></worksheet>");
  return out.join("");
}

function build(text: string, { from, separator, typed }: SheetOptions): SheetParts {
  let header: string[];
  let count: number;
  let rowAt: (index: number) => unknown[];
  const notes: string[] = [];

  if (from === "json") {
    const table = jsonToTable(text);
    header = table.columns;
    count = table.rows.length;
    rowAt = (i) => header.map((c) => table.rows[i].get(c));
  } else {
    const body = text.replace(/^\uFEFF/, "");
    const [first, ...rows] = parseRows(body, separator === "auto" ? detectDelimiter(body) : separator);
    if (!first) throw new Error("There is nothing in this CSV yet.");
    const width = rows.reduce((w, r) => Math.max(w, r.length), first.length);
    header = Array.from({ length: width }, (_, i) => first[i] ?? "");
    count = rows.length;
    rowAt = (i) =>
      header.map((_, c) => {
        const value = rows[i][c] ?? "";
        const number = typed ? asNumber(value) : null;
        // Exact because `asNumber` allows only what a double can hold.
        return number === null ? value : new Plain(number);
      });
  }
  if (header.length > MAX_COLS) {
    throw new Error(`This has ${header.length.toLocaleString()} columns. Excel holds ${MAX_COLS.toLocaleString()}.`);
  }

  const shown = Math.min(count, PREVIEW_ROWS);
  const asText = (v: unknown) =>
    v === null || v === undefined
      ? ""
      : v instanceof ExactNumber || v instanceof Plain
        ? v.source
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
  const widths = header.map((h) => h.length);
  for (let i = 0; i < Math.min(count, 1000); i++) {
    rowAt(i).forEach((v, c) => (widths[c] = Math.max(widths[c], asText(v).length)));
  }
  const fitted = widths.map((w) => Math.min(60, Math.max(8, w + 2)));

  const counted: Notes = { cut: 0 };
  const sheets: string[] = [];
  const perSheet = MAX_ROWS - 1;
  for (let start = 0; start === 0 || start < count; start += perSheet) {
    const end = Math.min(count, start + perSheet);
    const rows = {
      *[Symbol.iterator]() {
        for (let i = start; i < end; i++) {
          yield rowAt(i).map((v) => (v instanceof Plain ? Number(v.source) : v));
        }
      },
    };
    sheets.push(sheetXml(header, rows, fitted, typed, counted));
  }
  if (sheets.length > 1) {
    notes.push(`Excel holds ${MAX_ROWS.toLocaleString()} rows on a sheet, so this is spread over ${sheets.length} sheets.`);
  }
  if (counted.cut > 0) {
    notes.push(
      `${counted.cut === 1 ? "1 value was" : `${counted.cut} values were`} longer than the ${MAX_CELL.toLocaleString()} characters an Excel cell holds, and cut to fit.`,
    );
  }
  return {
    sheets,
    rows: count,
    cols: header.length,
    preview: [header, ...Array.from({ length: shown }, (_, i) => rowAt(i).map(asText))].map((r) =>
      r.slice(0, PREVIEW_COLS),
    ),
    notes,
    error: "",
  };
}

/** A CSV value that is a number, with the digits it was written with. */
class Plain {
  constructor(readonly source: string) {}
}

export function toSheets(text: string, options: SheetOptions): SheetParts {
  const nothing = { sheets: [], rows: 0, cols: 0, preview: [], notes: [] };
  if (!text.trim()) return { ...nothing, error: "" };
  try {
    return build(text, options);
  } catch (e) {
    return { ...nothing, error: e instanceof Error ? e.message : "This could not be read." };
  }
}
