import { describe, it, expect } from "vitest";
import { csvToJson, detectDelimiter } from "@/lib/tools/csv-to-json";

const rows = (csv: string, separator?: Parameters<typeof csvToJson>[1]) =>
  JSON.parse(csvToJson(csv, separator).json);

describe("detectDelimiter", () => {
  it.each([
    [",", "a,b\n1,2"],
    [";", "a;b\n1;2"],
    ["\t", "a\tb\n1\t2"],
    ["|", "a|b\n1|2"],
    [",", "only\nvalue; with, marks"],
    [";", "name;price\nTea;1,50\nCake;3,20"],
    [",", "name,note\nAda,one; two\nBob,three"],
    ["\t", "name\tplace\nAda\tParis, France\nBob\tRome, Italy"],
    ["\t", "Last, First\tAge\nLovelace, Ada\t36"],
    [",", '"a;b;c",d\n"1;2;3",4'],
  ])("picks %j", (want, csv) => {
    expect(detectDelimiter(csv)).toBe(want);
  });
});

describe("csvToJson", () => {
  it("loses no cell of an awkward sheet", () => {
    const csv = "id,,id,id_2\n1,2,3,4,5,6\n7,8";
    const values = rows(csv).flatMap((r: Record<string, string>) => Object.values(r).filter(Boolean));
    expect(values.sort()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
  });

  it("never renames a repeat onto a name that is already there", () => {
    expect(rows("id,id,id_2\na,b,c")).toEqual([{ id: "a", id_3: "b", id_2: "c" }]);
  });

  it("does not call a trailing separator a column", () => {
    const result = csvToJson("a,b\n1,2,\n3,4,");
    expect(result.cols).toBe(2);
    expect(result.notes).toEqual([]);
  });

  it("obeys a separator chosen by hand", () => {
    expect(rows("a,b;c\n1,2;3", ";")).toEqual([{ "a,b": "1,2", c: "3" }]);
  });

  it("drops the byte-order mark Excel writes, which is not part of the first name", () => {
    expect(rows("\uFEFFname,n\nAda,1")).toEqual([{ name: "Ada", n: "1" }]);
  });

  it("keeps a column whose name is special to JavaScript", () => {
    expect(csvToJson("__proto__,a\nx,y").json).toContain('"__proto__": "x"');
  });

  it("treats a quote in the middle of a value as a character", () => {
    expect(rows('item,size\nPipe,5" steel\nBolt,2')).toEqual([
      { item: "Pipe", size: '5" steel' },
      { item: "Bolt", size: "2" },
    ]);
    expect(rows('a,b\n"x"y"z,""\n')).toEqual([{ a: 'xy"z', b: "" }]);
  });
});
