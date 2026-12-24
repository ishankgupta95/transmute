import { describe, expect, it } from "vitest";
import { jsonToCsv } from "@/lib/tools/json-to-csv";

describe("jsonToCsv", () => {
  it("flattens nested objects and lines up rows with different keys", () => {
    const json = '[{"a":1,"b":{"c":"x"}},{"b":{"d":null},"e":[1,2]}]';
    expect(jsonToCsv(json)).toEqual({
      csv: 'a,b.c,b.d,e\n1,x,,\n,,,"[1,2]"',
      rows: 2,
      cols: 4,
      error: "",
    });
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(jsonToCsv('[{"a":"x,y","b":"say \\"hi\\"","c":"1\\n2"}]').csv).toBe(
      'a,b,c\n"x,y","say ""hi""","1\n2"',
    );
  });

  it("explains input it cannot use", () => {
    expect(jsonToCsv("{}").error).toMatch(/non-empty JSON array/);
    expect(jsonToCsv("[1]").error).toMatch(/must be an object/);
    expect(jsonToCsv("[").error).not.toBe("");
    expect(jsonToCsv("  ").error).toBe("");
  });

  it("keeps every digit of a number too long for a double", () => {
    expect(jsonToCsv('[{"id":12345678901234567890,"n":1.5,"list":[9007199254740993]}]').csv).toBe(
      "id,n,list\n12345678901234567890,1.5,[9007199254740993]",
    );
  });

  it("loses no column: empty objects, clashing paths and special names all stay", () => {
    expect(jsonToCsv('[{"a.b":1,"a":{"b":2},"m":{},"__proto__":3}]')).toMatchObject({
      csv: "a.b,a.b_2,m,__proto__\n1,2,,3",
      cols: 4,
    });
  });

  it("writes a lone empty value so the row is not a blank line", () => {
    expect(jsonToCsv('[{"a":""},{"a":"x"}]').csv).toBe('a\n""\nx');
  });
});
