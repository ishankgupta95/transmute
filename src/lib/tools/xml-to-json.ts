/**
 * XML → JSON.
 *
 * An element becomes an object, or just its text when text is all it has.
 * Attributes get an "@" in front of the name, text beside other things is
 * "#text", and an element that repeats becomes a list.
 */

export interface XmlJsonOptions {
  /** 12 and true as values, instead of text. */
  typed: boolean;
  attributes: boolean;
}

export interface XmlJsonResult {
  json: string;
  elements: number;
  /** Text and elements were mixed, so their order was lost. */
  mixed: boolean;
}

/** Numbers JSON would write back the same way. 007 and 1.50 stay text. */
function typedValue(text: string): string | number | boolean {
  if (text === "true" || text === "false") return text === "true";
  if (/^-?\d/.test(text) && String(Number(text)) === text) return Number(text);
  return text;
}

export function xmlToJson(xml: string, { typed, attributes }: XmlJsonOptions): XmlJsonResult {
  const doc = new DOMParser().parseFromString(xml.trim(), "application/xml");
  const failure = doc.querySelector("parsererror");
  if (failure) {
    const reason = /error on line (\d+) at column (\d+): ([^\n]*)/.exec(failure.textContent ?? "");
    throw new Error(
      reason
        ? `This XML has a mistake on line ${reason[1]}, column ${reason[2]}: ${reason[3]}`
        : "This is not valid XML.",
    );
  }

  let elements = 0;
  let mixed = false;
  const value = (text: string) => (typed ? typedValue(text) : text);

  const convert = (element: Element): unknown => {
    elements++;
    // A Map, because an element may be called "__proto__" or "constructor".
    const out = new Map<string, unknown>();
    if (attributes) for (const { name, value: v } of element.attributes) out.set(`@${name}`, value(v));

    let text = "";
    let pieces = 0;
    const lists = new Set<string>();
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
        text += node.nodeValue ?? "";
        if (node.nodeValue?.trim()) pieces++;
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const child = node as Element;
      const converted = convert(child);
      const name = child.nodeName;
      if (!out.has(name)) out.set(name, converted);
      else if (lists.has(name)) (out.get(name) as unknown[]).push(converted);
      else {
        lists.add(name);
        out.set(name, [out.get(name), converted]);
      }
    }
    const keepSpace = element.getAttribute("xml:space") === "preserve";
    const words = keepSpace ? text : text.trim();
    if (out.size === 0) return words === "" ? null : value(words);
    if (words) {
      out.set("#text", value(words));
      if (pieces > 0 && element.children.length > 0) mixed = true;
    }
    return Object.fromEntries(out);
  };

  const root = doc.documentElement;
  const json = JSON.stringify(Object.fromEntries([[root.nodeName, convert(root)]]), null, 2);
  return { json, elements, mixed };
}
