/**
 * XML pretty-print / minify that moves whitespace and nothing else.
 *
 * The browser's parser decides whether the document is valid; its error is the
 * one shown. The output is then built from the SOURCE text, not from the parsed
 * tree, because the tree has already lost things a formatter must hand back:
 * the `<?xml?>` line, a DOCTYPE's entity declarations, `&copy;` (expanded),
 * `&#10;` inside an attribute, the quotes someone chose, and whether an empty
 * element was `<a/>` or `<a></a>`.
 */

function check(xml: string): void {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const errorNode = doc.querySelector("parsererror");
  if (errorNode) throw new Error(errorNode.textContent ?? "Invalid XML");
}

interface XmlElement {
  kind: "element";
  open: string;
  /** Empty for a self-closing element, whose `open` is the whole of it. */
  close: string;
  children: XmlNode[];
  /** `xml:space="preserve"` here or on an ancestor. */
  preserve: boolean;
}
type XmlNode =
  | XmlElement
  | { kind: "text"; source: string }
  /** CDATA is character data; comments, instructions and the DOCTYPE are not. */
  | { kind: "cdata" | "other"; source: string };

/** Index just past the `>` that ends the tag or DOCTYPE starting at `from`. */
function endOfMarkup(xml: string, from: number): number {
  let brackets = 0;
  for (let i = from + 1; i < xml.length; i++) {
    const ch = xml[i];
    if (ch === '"' || ch === "'") i = xml.indexOf(ch, i + 1);
    else if (brackets > 0 && xml.startsWith("<!--", i)) i = xml.indexOf("-->", i) + 2;
    else if (brackets > 0 && xml.startsWith("<?", i)) i = xml.indexOf("?>", i) + 1;
    else if (ch === "[") brackets++;
    else if (ch === "]") brackets--;
    else if (ch === ">" && brackets === 0) return i + 1;
  }
  return xml.length;
}

const past = (xml: string, end: string, from: number) => {
  const at = xml.indexOf(end, from);
  return at === -1 ? xml.length : at + end.length;
};

/** Only ever called on text the parser has accepted. */
function read(xml: string): XmlNode[] {
  const top: XmlNode[] = [];
  const open: XmlElement[] = [];
  const add = (node: XmlNode) => (open.at(-1)?.children ?? top).push(node);

  for (let i = 0; i < xml.length; ) {
    if (xml[i] !== "<") {
      const next = xml.indexOf("<", i);
      const end = next === -1 ? xml.length : next;
      add({ kind: "text", source: xml.slice(i, end) });
      i = end;
      continue;
    }
    if (xml.startsWith("<![CDATA[", i)) {
      const end = past(xml, "]]>", i);
      add({ kind: "cdata", source: xml.slice(i, end) });
      i = end;
      continue;
    }
    if (xml[i + 1] === "!" || xml[i + 1] === "?") {
      const end = xml.startsWith("<!--", i)
        ? past(xml, "-->", i + 4)
        : xml[i + 1] === "?"
          ? past(xml, "?>", i)
          : endOfMarkup(xml, i);
      add({ kind: "other", source: xml.slice(i, end) });
      i = end;
      continue;
    }
    const end = endOfMarkup(xml, i);
    const tag = xml.slice(i, end);
    i = end;
    if (tag[1] === "/") {
      const closed = open.pop();
      if (closed) closed.close = tag;
      continue;
    }
    const space = /\sxml:space\s*=\s*["'](\w+)["']/.exec(tag)?.[1];
    const node: XmlElement = {
      kind: "element",
      open: tag,
      close: "",
      children: [],
      preserve: space ? space === "preserve" : (open.at(-1)?.preserve ?? false),
    };
    add(node);
    if (!tag.endsWith("/>")) open.push(node);
  }
  return top;
}

function hasCharacterData(nodes: readonly XmlNode[]): boolean {
  return nodes.some((n) => n.kind === "cdata" || (n.kind === "text" && n.source.trim() !== ""));
}

/**
 * Drop the whitespace-only text that is pure layout, and only that. XML alone
 * cannot say which whitespace is ignorable — that needs a DTD — so this takes
 * the signals that are available:
 *
 *  - it must CONTAIN A NEWLINE. `<b>Hello</b> <i>world</i>` renders as two
 *    words; deleting that single space joins them. A `>\n  <` boundary is
 *    someone's indentation.
 *  - its parent must have no real character data of its own, so a lone `"\n"`
 *    between two inline elements inside a paragraph of prose is left alone.
 *  - nothing above it says `xml:space="preserve"`.
 */
function dropLayout(nodes: readonly XmlNode[], atTop: boolean): XmlNode[] {
  const insideProse = !atTop && hasCharacterData(nodes);
  const kept: XmlNode[] = [];
  for (const node of nodes) {
    if (node.kind === "text" && !insideProse) {
      if (atTop || (node.source.trim() === "" && node.source.includes("\n"))) continue;
    }
    kept.push(
      node.kind === "element" && !node.preserve
        ? { ...node, children: dropLayout(node.children, false) }
        : node,
    );
  }
  return kept;
}

/** One node, and everything under it, exactly as it was written. */
function verbatim(node: XmlNode): string {
  return node.kind === "element"
    ? node.open + node.children.map(verbatim).join("") + node.close
    : node.source;
}

function print(node: XmlNode, depth: number, out: string[]): void {
  const pad = "  ".repeat(depth);
  // Empty, simple-text and mixed-content elements print whole, on one line —
  // that is what keeps a multi-line text node as it was, and what stops a
  // significant space between elements being indented away.
  if (
    node.kind !== "element" ||
    node.preserve ||
    node.children.length === 0 ||
    node.children.some((c) => c.kind === "text" || c.kind === "cdata")
  ) {
    out.push(pad + verbatim(node));
    return;
  }
  out.push(pad + node.open);
  for (const child of node.children) print(child, depth + 1, out);
  out.push(pad + node.close);
}

function prepare(xml: string): XmlNode[] {
  // A pasted document often starts with a blank line, which is fatal in front
  // of an XML declaration and means nothing.
  const source = xml.trim();
  check(source);
  return dropLayout(read(source), true);
}

export function formatXml(xml: string): string {
  const out: string[] = [];
  for (const node of prepare(xml)) print(node, 0, out);
  return out.join("\n");
}

export function minifyXml(xml: string): string {
  return prepare(xml).map(verbatim).join("");
}
