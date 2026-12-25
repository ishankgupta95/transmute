import { describe, expect, it } from "vitest";
import { xmlToJson } from "@/lib/tools/xml-to-json";

const read = (xml: string, options = {}) => JSON.parse(xmlToJson(xml, { typed: false, attributes: true, ...options }).json);

describe("XML to JSON", () => {
  it("keeps attributes, gathers repeats and marks empties", () => {
    expect(read('<r id="7"><a>1</a><a>007</a><b/></r>')).toEqual({ r: { "@id": "7", a: ["1", "007"], b: null } });
  });
  it("puts text beside attributes under #text", () => {
    expect(read('<p lang="en">Hi</p>')).toEqual({ p: { "@lang": "en", "#text": "Hi" } });
  });
  it("can leave attributes out", () => {
    expect(read('<p lang="en">Hi</p>', { attributes: false })).toEqual({ p: "Hi" });
  });
  it("reads only the numbers that lose nothing", () => {
    expect(read("<r><a>12</a><b>007</b><c>1.50</c><d>true</d><e>1e3</e></r>", { typed: true })).toEqual({
      r: { a: 12, b: "007", c: "1.50", d: true, e: "1e3" },
    });
  });
  it("takes CDATA and entities as text, and drops comments", () => {
    expect(read("<r><!-- no --><a><![CDATA[<b>&]]></a><c>&lt;&amp;</c></r>")).toEqual({ r: { a: "<b>&", c: "<&" } });
  });
  it("keeps namespaced names", () => {
    expect(read('<x:r xmlns:x="u"><x:a>1</x:a></x:r>')["x:r"]["x:a"]).toBe("1");
  });
  it("warns when text and elements are mixed", () => {
    const options = { typed: false, attributes: true };
    expect(xmlToJson("<p>one <b>two</b> three</p>", options).mixed).toBe(true);
    expect(xmlToJson("<p>\n  <b>two</b>\n</p>", options).mixed).toBe(false);
  });
  it("is not confused by an element called __proto__", () => {
    const { json } = xmlToJson("<r><__proto__>x</__proto__></r>", { typed: false, attributes: true });
    expect(json).toContain('"__proto__": "x"');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
  it("refuses broken XML", () => {
    expect(() => read("<r><a></r>")).toThrow();
  });
});
