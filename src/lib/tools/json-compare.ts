import { ExactNumber, parseExact } from "./json-to-csv";

/**
 * What changed between two JSON documents, by meaning rather than by line:
 * spacing and the order of an object's names are not differences.
 */

export type ChangeKind = "added" | "removed" | "changed";

export interface JsonChange {
  /** `$.users[2].name`, or `$["odd name"]`. */
  path: string;
  kind: ChangeKind;
  /** JSON text. Absent on the side that has no such value. */
  before?: string;
  after?: string;
}

export interface JsonCompareOptions {
  right: string;
  /** Compare lists as sets, so moving an item is not a change. */
  anyOrder: boolean;
}

export interface JsonCompareResult {
  changes: JsonChange[];
  /** More were found than `MAX_CHANGES`. */
  more: boolean;
  /** Which side did not parse, and why. */
  errors: { left: string; right: string };
}

export const MAX_CHANGES = 5_000;
/** Past this many comparisons, lists are matched by position instead. */
const MAX_LIST_WORK = 4_000_000;

/** One text per value, equal exactly when the values are. */
function fingerprint(value: unknown, anyOrder: boolean): string {
  if (value instanceof ExactNumber) return value.source;
  if (Array.isArray(value)) {
    const items = value.map((v) => fingerprint(v, anyOrder));
    return `[${(anyOrder ? items.sort() : items).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}:${fingerprint(v, anyOrder)}`)
      .sort();
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof ExactNumber);

const step = (path: string, key: string) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

/** Pairs of equal items in order, longest run first: [left index, right index]. */
function commonItems(a: readonly string[], b: readonly string[]): [number, number][] {
  const pairs: [number, number][] = [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) pairs.push([start, start++]);
  let endA = a.length;
  let endB = b.length;
  const tail: [number, number][] = [];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) tail.push([--endA, --endB]);
  const n = endA - start;
  const m = endB - start;
  if (n && m && n * m <= MAX_LIST_WORK) {
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] =
          a[start + i] === b[start + j]
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
      else j++;
    }
  }
  return pairs.concat(tail.reverse());
}

function compare(left: unknown, right: unknown, anyOrder: boolean): { changes: JsonChange[]; more: boolean } {
  const changes: JsonChange[] = [];
  let more = false;
  const show = (v: unknown) => JSON.stringify(v, null, 2);
  const note = (change: JsonChange) => {
    if (changes.length < MAX_CHANGES) changes.push(change);
    else more = true;
  };

  const walk = (a: unknown, b: unknown, path: string): void => {
    if (more) return;
    if (isObject(a) && isObject(b)) {
      const other = new Map(Object.entries(b));
      for (const [key, value] of Object.entries(a)) {
        const at = step(path, key);
        if (other.has(key)) walk(value, other.get(key), at);
        else note({ path: at, kind: "removed", before: show(value) });
      }
      const mine = new Set(Object.keys(a));
      for (const [key, value] of other) {
        if (!mine.has(key)) note({ path: step(path, key), kind: "added", after: show(value) });
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const prints = [a, b].map((list) => list.map((v) => fingerprint(v, anyOrder)));
      if (anyOrder) {
        const spare = new Map<string, number>();
        for (const p of prints[1]) spare.set(p, (spare.get(p) ?? 0) + 1);
        a.forEach((value, i) => {
          const left = spare.get(prints[0][i]) ?? 0;
          if (left > 0) spare.set(prints[0][i], left - 1);
          else note({ path: `${path}[${i}]`, kind: "removed", before: show(value) });
        });
        b.forEach((value, i) => {
          const left = spare.get(prints[1][i]) ?? 0;
          if (left > 0) {
            spare.set(prints[1][i], left - 1);
            note({ path: `${path}[${i}]`, kind: "added", after: show(value) });
          }
        });
        return;
      }
      // Between two equal items, what is left is the same item edited, by position.
      let i = 0;
      let j = 0;
      for (const [nextA, nextB] of [...commonItems(prints[0], prints[1]), [a.length, b.length]]) {
        while (i < nextA && j < nextB) walk(a[i++], b[j], `${path}[${j++}]`);
        while (i < nextA) note({ path: `${path}[${i}]`, kind: "removed", before: show(a[i++]) });
        while (j < nextB) note({ path: `${path}[${j}]`, kind: "added", after: show(b[j++]) });
        i = nextA + 1;
        j = nextB + 1;
      }
      return;
    }
    if (fingerprint(a, anyOrder) !== fingerprint(b, anyOrder)) {
      note({ path, kind: "changed", before: show(a), after: show(b) });
    }
  };

  walk(left, right, "$");
  return { changes, more };
}

export function compareJson(text: string, { right, anyOrder }: JsonCompareOptions): JsonCompareResult {
  const errors = { left: "", right: "" };
  const read = (source: string, side: "left" | "right"): unknown => {
    try {
      return parseExact(source);
    } catch (e) {
      errors[side] = e instanceof Error ? e.message : "This is not valid JSON.";
      return undefined;
    }
  };
  const nothing = { changes: [], more: false };
  if (!text.trim() || !right.trim()) return { ...nothing, errors };
  const a = read(text, "left");
  const b = read(right, "right");
  if (errors.left || errors.right) return { ...nothing, errors };
  return { ...compare(a, b, anyOrder), errors };
}

/** The changes as text to keep or send. */
export function changesAsText(changes: readonly JsonChange[]): string {
  const mark = { added: "+", removed: "-", changed: "~" } as const;
  return changes
    .map((c) => {
      const values = [c.before, c.after].filter((v) => v !== undefined).map((v) => v.replace(/\s*\n\s*/g, " "));
      return `${mark[c.kind]} ${c.path}: ${values.join(" → ")}`;
    })
    .join("\n");
}
