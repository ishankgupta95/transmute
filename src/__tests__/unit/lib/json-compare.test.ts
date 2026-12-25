import { describe, expect, it } from "vitest";
import { changesAsText, compareJson, MAX_CHANGES } from "@/lib/tools/json-compare";

const diff = (left: string, right: string, anyOrder = false) => {
  const { changes, errors } = compareJson(left, { right, anyOrder });
  expect(errors).toEqual({ left: "", right: "" });
  return changes.map((c) => [c.kind, c.path, c.before, c.after]);
};

describe("comparing JSON by meaning", () => {
  it("ignores spacing, key order and how a number is written", () => {
    expect(diff('{"a":1,"b":[1,2]}', '{\n "b": [1, 2],\n "a": 1.0 }')).toEqual([]);
  });

  it("names what was added, removed and changed", () => {
    expect(diff('{"a":1,"b":2}', '{"a":"1","c":3}')).toEqual([
      ["changed", "$.a", "1", '"1"'],
      ["removed", "$.b", "2", undefined],
      ["added", "$.c", undefined, "3"],
    ]);
  });

  it("sees one addition when an item goes in at the front", () => {
    expect(diff("[1,2,3]", "[0,1,2,3]")).toEqual([["added", "$[0]", undefined, "0"]]);
  });

  it("looks inside a list item that changed", () => {
    expect(diff('[{"id":1,"n":"a"},{"id":2,"n":"b"}]', '[{"id":1,"n":"a"},{"id":2,"n":"c"}]')).toEqual([
      ["changed", "$[1].n", '"b"', '"c"'],
    ]);
  });

  it("tells long ids apart by their last digit", () => {
    expect(diff("12345678901234567890", "12345678901234567891")).toHaveLength(1);
  });

  it("can treat lists as sets", () => {
    expect(diff('["a","b","b"]', '["b","a","b"]')).not.toEqual([]);
    expect(diff('["a","b","b"]', '["b","a","b"]', true)).toEqual([]);
    expect(diff('["a","b","b"]', '["b","a"]', true)).toHaveLength(1);
  });

  it("quotes a name that is not a plain word", () => {
    expect(diff('{"a b":1}', '{"a b":2}')[0][1]).toBe('$["a b"]');
  });

  it("says which side has the mistake", () => {
    const { errors } = compareJson('{"a":1}', { right: '{"a":}', anyOrder: false });
    expect(errors.left).toBe("");
    expect(errors.right).not.toBe("");
  });

  it("stops listing at the limit", () => {
    const n = MAX_CHANGES + 50;
    const list = (v: number) => JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, v])));
    const result = compareJson(list(1), { right: list(2), anyOrder: false });
    expect(result.changes).toHaveLength(MAX_CHANGES);
    expect(result.more).toBe(true);
  });

  it("writes one line for each change", () => {
    const { changes } = compareJson('{"a":1}', { right: '{"a":2,"b":3}', anyOrder: false });
    expect(changesAsText(changes)).toBe("~ $.a: 1 → 2\n+ $.b: 3");
  });
});
