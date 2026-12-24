/** Builds TIFF files a tag at a time, so a test can state exactly what is stored. */

export interface TiffPageSpec {
  width: number;
  height: number;
  /** Tag number → values. Offsets and byte counts are filled in here. */
  tags: Record<number, number[]>;
  /** One entry per strip, tile or plane, already packed. */
  blocks: Uint8Array[];
}

export function tiffBytes(pages: TiffPageSpec[], littleEndian = true): ArrayBuffer {
  const parts: { at: number; bytes: Uint8Array }[] = [];
  let cursor = 8;
  const place = (bytes: Uint8Array): number => {
    const at = cursor;
    parts.push({ at, bytes });
    cursor += bytes.length + (bytes.length & 1);
    return at;
  };
  const longs = (values: number[]) => {
    const view = new DataView(new ArrayBuffer(values.length * 4));
    values.forEach((v, i) => view.setUint32(i * 4, v, littleEndian));
    return new Uint8Array(view.buffer);
  };

  const links: { at: number; next: number }[] = [];
  let first = 0;
  for (const page of pages) {
    const tiled = page.tags[322] !== undefined;
    const offsets = page.blocks.map(place);
    const tags: Record<number, number[]> = {
      256: [page.width],
      257: [page.height],
      ...page.tags,
      [tiled ? 324 : 273]: offsets,
      [tiled ? 325 : 279]: page.blocks.map((b) => b.length),
    };
    const entries = Object.entries(tags).map(([tag, values]) => ({
      tag: Number(tag),
      count: values.length,
      value: values.length === 1 ? values[0] : place(longs(values)),
    }));
    entries.sort((a, b) => a.tag - b.tag);
    const view = new DataView(new ArrayBuffer(2 + entries.length * 12 + 4));
    view.setUint16(0, entries.length, littleEndian);
    entries.forEach((e, i) => {
      view.setUint16(2 + i * 12, e.tag, littleEndian);
      view.setUint16(4 + i * 12, 4, littleEndian); // LONG
      view.setUint32(6 + i * 12, e.count, littleEndian);
      view.setUint32(10 + i * 12, e.value, littleEndian);
    });
    const at = place(new Uint8Array(view.buffer));
    if (links.length === 0) first = at;
    else links[links.length - 1].next = at;
    links.push({ at: at + 2 + entries.length * 12, next: 0 });
  }

  const out = new Uint8Array(cursor);
  for (const { at, bytes } of parts) out.set(bytes, at);
  const view = new DataView(out.buffer);
  out.set(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, first, littleEndian);
  for (const { at, next } of links) view.setUint32(at, next, littleEndian);
  return out.buffer;
}

/** TIFF LZW, in the usual form or the pre-1990 one (low bit first, late widening). */
export function packLzw(data: Uint8Array, old = false): Uint8Array {
  const out: number[] = [];
  let buffer = 0;
  let held = 0;
  let width = 9;
  const emit = (code: number) => {
    if (old) {
      buffer |= code << held;
      held += width;
      while (held >= 8) {
        out.push(buffer & 255);
        buffer >>>= 8;
        held -= 8;
      }
    } else {
      buffer = (buffer << width) | code;
      held += width;
      while (held >= 8) {
        out.push((buffer >> (held - 8)) & 255);
        held -= 8;
        buffer &= (1 << held) - 1;
      }
    }
  };
  let table = new Map<string, number>();
  let next = 258;
  const reset = () => {
    emit(256);
    table = new Map();
    next = 258;
    width = 9;
  };
  const codeOf = (s: string) => (s.length === 1 ? s.charCodeAt(0) : table.get(s)!);
  reset();
  let current = "";
  for (const byte of data) {
    const c = String.fromCharCode(byte);
    if (current === "" || table.has(current + c)) {
      current += c;
      continue;
    }
    emit(codeOf(current));
    table.set(current + c, next++);
    if (next + (old ? 0 : 1) > 1 << width) width++;
    if (next >= 4094) reset();
    current = c;
  }
  if (current) emit(codeOf(current));
  // The reader adds an entry for that last code too, which can widen the next.
  if (++next + (old ? 0 : 1) > 1 << width && width < 12) width++;
  emit(257);
  if (held > 0) out.push(old ? buffer & 255 : (buffer << (8 - held)) & 255);
  return Uint8Array.from(out);
}
