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
});
