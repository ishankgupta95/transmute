/**
 * Five-field cron: reading, checking and finding the next runs. Pure logic, so
 * it runs the same in the build-time prerender and in the browser.
 */

export type CronFieldKind = "minute" | "hour" | "day" | "month" | "weekday";

interface FieldSpec {
  readonly kind: CronFieldKind;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly names?: readonly string[];
}

const FIELDS: readonly FieldSpec[] = [
  { kind: "minute", label: "Minute", min: 0, max: 59 },
  { kind: "hour", label: "Hour", min: 0, max: 23 },
  { kind: "day", label: "Day of the month", min: 1, max: 31 },
  {
    kind: "month",
    label: "Month",
    min: 1,
    max: 12,
    names: ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"],
  },
  {
    kind: "weekday",
    label: "Weekday",
    min: 0,
    max: 7, // 0 and 7 are both Sunday
    names: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"],
  },
];

export interface CronSchedule {
  /** The five fields with day and month names turned into numbers. */
  readonly fields: readonly string[];
  readonly allowed: Readonly<Record<CronFieldKind, ReadonlySet<number>>>;
}

export type CronParse =
  | { readonly ok: true; readonly schedule: CronSchedule }
  | { readonly ok: false; readonly error: string };

function parseField(
  spec: FieldSpec,
  field: string,
): { text: string; values: Set<number> } | { error: string } {
  const { label, min, max, names } = spec;
  const values = new Set<number>();
  const text: string[] = [];

  const readValue = (raw: string): number | string => {
    const named = names?.indexOf(raw.toLowerCase()) ?? -1;
    if (named >= 0) return named + min;
    if (!/^\d+$/.test(raw)) return `${label}: “${raw}” is not a value cron understands here.`;
    const n = Number(raw);
    return n < min || n > max ? `${label}: ${raw} is out of range. Use ${min} to ${max}.` : n;
  };

  for (const term of field.split(",")) {
    const [range, stepText, ...more] = term.split("/");
    if (range === "" || more.length > 0) return { error: `${label}: “${field}” is incomplete.` };

    let step = 1;
    if (stepText !== undefined) {
      step = /^\d+$/.test(stepText) ? Number(stepText) : 0;
      if (step < 1) return { error: `${label}: the step after “/” must be 1 or more.` };
    }

    let from: number;
    let to: number;
    let base: string;
    if (range === "*") {
      from = min;
      to = max;
      base = "*";
    } else {
      const ends = range.split("-");
      if (ends.length > 2) return { error: `${label}: “${range}” is not a range.` };
      const read = ends.map(readValue);
      const bad = read.find((v) => typeof v === "string");
      if (typeof bad === "string") return { error: bad };
      from = read[0] as number;
      if (ends.length === 2) {
        to = read[1] as number;
        if (to < from) {
          return {
            error: `${label}: “${range}” runs backwards. Write it as two parts separated by a comma.`,
          };
        }
        base = `${from}-${to}`;
      } else {
        // "5/15" means from 5 to the end of the field; "5" is just 5.
        to = stepText === undefined ? from : max;
        base = String(from);
      }
    }
    for (let v = from; v <= to; v += step) values.add(spec.kind === "weekday" ? v % 7 : v);
    text.push(stepText === undefined ? base : `${base}/${step}`);
  }
  return { text: text.join(","), values };
}

export function parseCron(expression: string): CronParse {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) {
    return {
      ok: false,
      error: `Cron needs five fields: minute, hour, day, month and weekday. This has ${parts.length}.`,
    };
  }

  const fields: string[] = [];
  const allowed = {} as Record<CronFieldKind, Set<number>>;
  for (let i = 0; i < FIELDS.length; i++) {
    const parsed = parseField(FIELDS[i], parts[i]);
    if ("error" in parsed) return { ok: false, error: parsed.error };
    fields.push(parsed.text);
    allowed[FIELDS[i].kind] = parsed.values;
  }
  return { ok: true, schedule: { fields, allowed } };
}

/**
 * How far ahead to look. 29 February comes every four years, except that 2100
 * is not a leap year, so five of them can span 24 years.
 */
const HORIZON_DAYS = 366 * 30;

/**
 * The next `count` runs after `after`, in local time. Walks days rather than
 * minutes, which is what makes a decades-long look-ahead cheap.
 */
export function nextCronRuns({ fields, allowed }: CronSchedule, count: number, after: Date): Date[] {
  const runs: Date[] = [];
  const hours = [...allowed.hour].sort((a, b) => a - b);
  const minutes = [...allowed.minute].sort((a, b) => a - b);

  // POSIX/Vixie rule: when *both* day-of-month and day-of-week are restricted,
  // the job runs when EITHER matches. A field that starts with `*` counts as
  // unrestricted there, `*/2` included, and then both have to match.
  const eitherDay = !fields[2].startsWith("*") && !fields[4].startsWith("*");

  const [y, m, d] = [after.getFullYear(), after.getMonth(), after.getDate()];
  for (let i = 0; i < HORIZON_DAYS && runs.length < count; i++) {
    const day = new Date(y, m, d + i);
    if (!allowed.month.has(day.getMonth() + 1)) continue;
    const dom = allowed.day.has(day.getDate());
    const dow = allowed.weekday.has(day.getDay());
    if (!(eitherDay ? dom || dow : dom && dow)) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
        // The clocks going forward skip an hour; a time inside it never happens.
        if (at.getHours() !== hour || at <= after) continue;
        runs.push(at);
        if (runs.length === count) return runs;
      }
    }
  }
  return runs;
}
