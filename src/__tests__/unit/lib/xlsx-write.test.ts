import { describe, expect, it } from "vitest";
import { readXlsx } from "@/lib/tools/xlsx";
import { asDateSerial, asNumber, columnName, MAX_CELL, toSheets, type SheetOptions } from "@/lib/tools/xlsx-write";
import { sheetName, zipWorkbook } from "@/lib/tools/xlsx-zip";

const CSV: SheetOptions = { from: "csv", separator: "auto", typed: true };
const JSON_IN: SheetOptions = { from: "json", separator: "auto", typed: true };

async function back(text: string, options = CSV) {
  const parts = toSheets(text, options);
  expect(parts.error).toBe("");
  const zipped = await zipWorkbook(parts.sheets, "Data");
  const book = await readXlsx(new Uint8Array(await zipped.arrayBuffer()) as never);
  return { parts, rows: book.sheets[0].rows, book };
}

describe("which values become numbers", () => {
  it.each(["0", "12", "-3.5", "1234567890", "0.25"])("%s does", (v) => expect(asNumber(v)).toBe(v));
  it.each(["007", "1E5", "+44", "1,000", "1.", ".5", "-0", " 1", "12345678901234567890", "NaN", ""])(
    "%j stays text",
    (v) => expect(asNumber(v)).toBeNull(),
  );
});

describe("which values become dates", () => {
  it("uses Excel's day numbers", () => {
    expect(asDateSerial("1970-01-01")).toEqual({ serial: 25569, time: false });
    expect(asDateSerial("2024-03-01")).toEqual({ serial: 45352, time: false });
    expect(asDateSerial("2024-03-01 12:00")).toEqual({ serial: 45352.5, time: true });
  });
  it.each(["2024-02-30", "2024-13-01", "03/04/2024", "2024-03-01 25:00", "20240301"])("%s stays text", (v) =>
    expect(asDateSerial(v)).toBeNull(),
  );
});

describe("a CSV as a workbook", () => {
  it("comes back value for value", async () => {
    const { rows } = await back('id,name\n007,"Zoë, Ann"\n12345678901234567890,"two\nlines ""quoted"""\n1E5,=1+1\n');
    expect(rows).toEqual([
      ["id", "name"],
      ["007", "Zoë, Ann"],
      ["12345678901234567890", 'two\nlines "quoted"'],
      ["1E5", "=1+1"],
    ]);
  });

  it("stores numbers and dates as such, and formulas never", () => {
    const xml = toSheets("a,b,c\n12.5,2024-03-01,=HYPERLINK(1)\n", CSV).sheets[0];
    expect(xml).toContain("<v>12.5</v>");
    expect(xml).toContain("<v>45352</v>");
    expect(xml).not.toContain("<f>");
  });

  it("leaves everything as text when asked", () => {
    const xml = toSheets("a,b\n12.5,2024-03-01\n", { ...CSV, typed: false }).sheets[0];
    expect(xml).not.toMatch(/<v>(12\.5|45352)<\/v>/);
  });

  it.each([[";", ";"], ["\t", "\t"], ["|", "|"]])("finds the separator %j", async (sep) => {
    const { rows } = await back(`a${sep}b\nx${sep}y\n`);
    expect(rows).toEqual([["a", "b"], ["x", "y"]]);
  });

  it("survives characters XML cannot hold, and keeps edge spaces", async () => {
    const { rows } = await back('a,b\nx\u0001y,"  <&> "\n');
    expect(rows[1][0]).not.toContain("\u0001");
    expect(rows[1][1]).toBe("  <&> ");
  });

  it("cuts a cell Excel would refuse, and says so", async () => {
    const { rows, parts } = await back(`a\n${"x".repeat(MAX_CELL + 10)}\n`);
    expect(rows[1][0]).toHaveLength(MAX_CELL);
    expect(parts.notes.length).toBeGreaterThan(0);
  });
});

describe("a JSON list as a workbook", () => {
  it("opens nested objects into columns and keeps long ids", async () => {
    const { rows } = await back(
      '[{"id":1234567890123456789,"address":{"city":"Paris"},"tags":["x"]},{"id":2,"extra":true}]',
      JSON_IN,
    );
    expect(rows[0]).toEqual(["id", "address.city", "tags", "extra"]);
    expect(rows[1].slice(0, 3)).toEqual(["1234567890123456789", "Paris", '["x"]']);
    expect(rows[2][0]).toBe("2");
    expect(rows[2][3].toLowerCase()).toBe("true");
  });

  it("explains what it cannot take", () => {
    expect(toSheets('{"a":', JSON_IN).error).not.toBe("");
    expect(toSheets("12", JSON_IN).error).not.toBe("");
  });
});

it("names columns and tabs the way Excel allows", () => {
  expect([0, 25, 26, 701, 702, 16383].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA", "XFD"]);
  expect(sheetName("a/b:c*[d]")).not.toMatch(/[\\/?*[\]:]/);
  expect(sheetName("history")).toBe("Sheet1");
  expect(sheetName("x".repeat(60)).length).toBeLessThanOrEqual(31);
});
