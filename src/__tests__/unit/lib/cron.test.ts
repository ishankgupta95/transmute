import { describe, it, expect } from "vitest";
import { nextCronRuns, parseCron } from "@/lib/tools/cron";

const from = new Date(2026, 11, 24, 10, 30);
function schedule(expression: string) {
  const parsed = parseCron(expression);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.schedule;
}
const allowed = (expression: string, field: "minute" | "weekday" | "month") =>
  [...schedule(expression).allowed[field]].sort((a, b) => a - b);

describe("parseCron", () => {
  it.each([
    ["60 * * * *", /Minute: 60 is out of range\. Use 0 to 59/],
    ["0 24 * * *", /Hour: 24 is out of range/],
    ["0 0 0 * *", /Day of the month: 0 is out of range\. Use 1 to 31/],
    ["0 0 * 13 *", /Month: 13 is out of range/],
    ["0 0 * * 8", /Weekday: 8 is out of range/],
    ["0-75 * * * *", /Minute: 75 is out of range/],
    ["*/0 * * * *", /step/],
    ["*/x * * * *", /step/],
    ["1,,2 * * * *", /incomplete/],
    ["1/2/3 * * * *", /incomplete/],
    ["1-2-3 * * * *", /not a range/],
    ["0 0 * * FRI-MON", /runs backwards/],
    ["0 0 * * FUNDAY", /“FUNDAY” is not a value/],
    ["MON * * * *", /Minute: “MON” is not a value/],
    ["-5 * * * *", /not a value/],
    ["1.5 * * * *", /not a value/],
    ["0 0 * *", /five fields.*This has 4/],
  ])("rejects %s", (expression, message) => {
    const parsed = parseCron(expression);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(message);
  });

  it("counts a step from the start of its own term", () => {
    expect(allowed("5/15 * * * *", "minute")).toEqual([5, 20, 35, 50]);
    expect(allowed("0-10/5,30 * * * *", "minute")).toEqual([0, 5, 10, 30]);
  });

  it("reads names in any case, and both spellings of Sunday", () => {
    expect(allowed("0 0 * jan,Mar *", "month")).toEqual([1, 3]);
    expect(allowed("0 0 * * mon-FRI", "weekday")).toEqual([1, 2, 3, 4, 5]);
    expect(allowed("0 0 * * 7", "weekday")).toEqual([0]);
    expect(allowed("0 0 * * 5-7", "weekday")).toEqual([0, 5, 6]);
    expect(allowed("0 0 * * *", "weekday")).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe("nextCronRuns", () => {
  it("starts after the given moment, not on it", () => {
    const runs = nextCronRuns(schedule("30 10 * * *"), 2, from);
    expect(runs).toEqual([new Date(2026, 11, 25, 10, 30), new Date(2026, 11, 26, 10, 30)]);
  });

  it("finds five leap days even across 2100, which is not a leap year", () => {
    const runs = nextCronRuns(schedule("0 0 29 2 *"), 5, new Date(2096, 2, 1));
    expect(runs.map((r) => r.getFullYear())).toEqual([2104, 2108, 2112, 2116, 2120]);
  });

  it("returns nothing for a date that does not exist", () => {
    expect(nextCronRuns(schedule("0 0 30 2 *"), 5, from)).toEqual([]);
  });

  it("agrees with a minute-by-minute walk of the calendar", () => {
    for (const expression of ["*/7 3-5 * * *", "15 */6 1,15 * 2", "0 12 * 1-3 1-5", "59 23 31 * *"]) {
      const { fields, allowed: ok } = schedule(expression);
      const either = fields[2] !== "*" && fields[4] !== "*";
      const slow: number[] = [];
      const t = new Date(from);
      for (let i = 0; i < 400_000 && slow.length < 5; i++) {
        t.setMinutes(t.getMinutes() + 1);
        const dom = ok.day.has(t.getDate());
        const dow = ok.weekday.has(t.getDay());
        if (
          ok.minute.has(t.getMinutes()) &&
          ok.hour.has(t.getHours()) &&
          ok.month.has(t.getMonth() + 1) &&
          (either ? dom || dow : dom && dow)
        )
          slow.push(t.getTime());
      }
      expect(slow).toHaveLength(5);
      expect(nextCronRuns(schedule(expression), 5, from).map((r) => r.getTime()), expression).toEqual(slow);
    }
  });

  it("counts */2 as unrestricted when both day fields are set, as cron does", () => {
    // Odd dates that are also Mondays, not odd dates or Mondays.
    const runs = nextCronRuns(schedule("0 0 */2 * 1"), 4, new Date(2026, 0, 1));
    expect(runs.map((r) => [r.getDate(), r.getDay()])).toEqual([[5, 1], [19, 1], [9, 1], [23, 1]]);
  });
});
