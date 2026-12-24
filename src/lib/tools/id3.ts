/**
 * Reads and writes the ID3v2 tag at the front of an MP3.
 *
 * Only the tag is rebuilt. The sound is copied byte for byte, and so is every
 * frame this editor has no field for (ratings, lyrics, replay gain).
 */

export interface Mp3Cover {
  mime: string;
  bytes: Uint8Array;
}

export interface Mp3Tags {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  year: string;
  track: string;
  genre: string;
  comment: string;
  cover: Mp3Cover | null;
}

export const EMPTY_TAGS: Mp3Tags = {
  title: "",
  artist: "",
  album: "",
  albumArtist: "",
  year: "",
  track: "",
  genre: "",
  comment: "",
  cover: null,
};

type TextField = Exclude<keyof Mp3Tags, "cover">;

/** ID3v2.2 used three letters for each of these. */
const FIELDS: readonly { field: TextField; ids: readonly string[]; old: string }[] = [
  { field: "title", ids: ["TIT2"], old: "TT2" },
  { field: "artist", ids: ["TPE1"], old: "TP1" },
  { field: "album", ids: ["TALB"], old: "TAL" },
  { field: "albumArtist", ids: ["TPE2"], old: "TP2" },
  { field: "year", ids: ["TYER", "TDRC"], old: "TYE" },
  { field: "track", ids: ["TRCK"], old: "TRK" },
  { field: "genre", ids: ["TCON"], old: "TCO" },
];

const GENRES =
  "Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native US,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock".split(
    ",",
  );

interface Frame {
  id: string;
  flags: number;
  data: Uint8Array;
}

export interface ReadTag {
  tags: Mp3Tags;
  /** Frames with no field here, kept as they are. */
  others: Frame[];
  /** The version to write back, so the kept frames stay valid. */
  version: 3 | 4;
  /** Where the sound starts and ends. */
  from: number;
  to: number;
}

const latin1 = new TextDecoder("latin1");
const synchsafe = (b: Uint8Array, at: number) =>
  ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);
const big = (b: Uint8Array, at: number, n: number) => {
  let v = 0;
  for (let i = 0; i < n; i++) v = v * 256 + (b[at + i] ?? 0);
  return v;
};

/** Undo the zero bytes ID3 slips in after 0xFF. */
function restore(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[n++] = bytes[i];
    if (bytes[i] === 0xff && bytes[i + 1] === 0) i++;
  }
  return out.subarray(0, n);
}

function decodeText(encoding: number, bytes: Uint8Array): string {
  if (encoding === 1 || encoding === 2) {
    const little = bytes[0] === 0xff && bytes[1] === 0xfe;
    const marked = little || (bytes[0] === 0xfe && bytes[1] === 0xff);
    const label = little ? "utf-16le" : marked || encoding === 2 ? "utf-16be" : "utf-16le";
    return new TextDecoder(label).decode(marked ? bytes.subarray(2) : bytes);
  }
  return (encoding === 3 ? new TextDecoder() : latin1).decode(bytes);
}

/** Split after the first terminator: one zero, or two on an even boundary. */
function splitText(encoding: number, bytes: Uint8Array): [Uint8Array, Uint8Array] {
  const wide = encoding === 1 || encoding === 2;
  for (let i = 0; i < bytes.length; i += wide ? 2 : 1) {
    if (bytes[i] === 0 && (!wide || bytes[i + 1] === 0)) {
      return [bytes.subarray(0, i), bytes.subarray(i + (wide ? 2 : 1))];
    }
  }
  return [bytes, new Uint8Array(0)];
}

function textOf(frame: Frame): string {
  // Several values are separated by a zero.
  return decodeText(frame.data[0], frame.data.subarray(1))
    .replace(/\0+$/, "")
    .split("\0")
    .map((part) => part.replace(/^\ufeff/, ""))
    .join(" / ");
}

function genreName(text: string): string {
  const coded = /^\(?(\d{1,3})\)?(.*)$/.exec(text);
  if (!coded) return text;
  return coded[2].trim() || GENRES[Number(coded[1])] || text;
}

function readFrames(body: Uint8Array, major: number, allUnsynced: boolean): Frame[] {
  const old = major === 2;
  const head = old ? 6 : 10;
  const frames: Frame[] = [];
  for (let at = 0; at + head <= body.length; ) {
    const id = latin1.decode(body.subarray(at, at + (old ? 3 : 4)));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let size = old ? big(body, at + 3, 3) : major === 4 ? synchsafe(body, at + 4) : big(body, at + 4, 4);
    if (major === 4) {
      // Some writers put a plain number here. Only one of the two lands on a frame.
      const plain = big(body, at + 4, 4);
      const lands = (n: number) =>
        at + head + n === body.length || /^([A-Z0-9]{4}|\0)/.test(latin1.decode(body.subarray(at + head + n, at + head + n + 4)));
      if (size !== plain && !lands(size) && lands(plain)) size = plain;
    }
    const end = at + head + size;
    if (size === 0 || end > body.length) break;
    const flags = old ? 0 : big(body, at + 8, 2);
    let data = body.subarray(at + head, end);
    let kept = flags;
    if (major === 4) {
      const lengthNoted = (flags & 1) !== 0;
      if (lengthNoted) data = data.subarray(4);
      if (flags & 2 || allUnsynced) data = restore(data);
      // Compressed or locked frames keep their length note, or they can't be read.
      if (flags & 0x0c) data = body.subarray(at + head, end);
      else kept &= ~3;
    }
    frames.push({ id, flags: kept, data });
    at = end;
  }
  return frames;
}

export async function readMp3Tags(file: Blob): Promise<ReadTag> {
  const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  const tags: Mp3Tags = { ...EMPTY_TAGS };
  const others: Frame[] = [];
  let from = 0;
  let version: 3 | 4 = 3;

  if (latin1.decode(head.subarray(0, 3)) === "ID3" && head[3] >= 2 && head[3] <= 4) {
    const major = head[3];
    const size = synchsafe(head, 6);
    from = 10 + size + (major === 4 && head[5] & 0x10 ? 10 : 0);
    version = major === 4 ? 4 : 3;
    let body = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer()) as Uint8Array;
    const unsynced = (head[5] & 0x80) !== 0;
    if (unsynced && major < 4) body = restore(body);
    if (major > 2 && head[5] & 0x40) {
      body = body.subarray(major === 4 ? synchsafe(body, 0) : big(body, 0, 4) + 4);
    }

    for (const frame of readFrames(body, major, unsynced)) {
      const readable = (frame.flags & (major === 4 ? 0x0c : 0xc0)) === 0;
      const known = readable && FIELDS.find((f) => f.ids.includes(frame.id) || f.old === frame.id);
      if (known) {
        const text = textOf(frame);
        tags[known.field] ||= known.field === "genre" ? genreName(text) : text;
      } else if (readable && (frame.id === "COMM" || frame.id === "COM")) {
        const encoding = frame.data[0];
        const [about, text] = splitText(encoding, frame.data.subarray(4));
        // A comment with a heading belongs to a program (iTunes keeps several).
        if (decodeText(encoding, about) === "" && !tags.comment) {
          tags.comment = decodeText(encoding, text).replace(/\0+$/, "");
        } else if (frame.id === "COMM") others.push(frame);
      } else if (readable && (frame.id === "APIC" || frame.id === "PIC") && !tags.cover) {
        const encoding = frame.data[0];
        const [mime, afterMime] =
          frame.id === "PIC"
            ? [frame.data.subarray(1, 4), frame.data.subarray(4)]
            : splitText(0, frame.data.subarray(1));
        const [, bytes] = splitText(encoding, afterMime.subarray(1));
        const kind = latin1.decode(mime).toLowerCase();
        tags.cover = { mime: kind.includes("png") ? "image/png" : "image/jpeg", bytes: bytes.slice() };
      } else if (major > 2) {
        others.push(frame);
      }
    }
  }

  // The 128-byte tag at the end, from before this one existed.
  let to = file.size;
  if (file.size - from >= 128) {
    const tail = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
    if (latin1.decode(tail.subarray(0, 3)) === "TAG") {
      to = file.size - 128;
      const part = (at: number, n: number) => latin1.decode(tail.subarray(at, at + n)).split("\0")[0].trim();
      tags.title ||= part(3, 30);
      tags.artist ||= part(33, 30);
      tags.album ||= part(63, 30);
      tags.year ||= part(93, 4);
      tags.comment ||= part(97, 28);
      if (tail[125] === 0 && tail[126] > 0) tags.track ||= String(tail[126]);
      tags.genre ||= GENRES[tail[127]] ?? "";
    }
  }
  return { tags, others, version, from, to };
}

function join(parts: readonly (Uint8Array | readonly number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

/** The text and the zero that ends it, in the plainest encoding that holds it. */
function encodeText(text: string, version: 3 | 4): { encoding: number; bytes: Uint8Array; end: number[] } {
  if (version === 4) return { encoding: 3, bytes: new TextEncoder().encode(text), end: [0] };
  if (/^[\0-\xff]*$/.test(text)) return { encoding: 0, bytes: ascii(text), end: [0] };
  const wide = new Uint8Array(2 + text.length * 2);
  wide.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    wide[2 + i * 2] = code & 0xff;
    wide[3 + i * 2] = code >> 8;
  }
  return { encoding: 1, bytes: wide, end: [0, 0] };
}

function frameBytes({ id, flags, data }: Frame, version: 3 | 4): Uint8Array {
  const n = data.length;
  const size =
    version === 4
      ? [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]
      : [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  return join([ascii(id), size, [flags >> 8, flags & 0xff], data]);
}

/** The file again with these tags. The sound is not touched. */
export function writeMp3Tags(file: Blob, read: ReadTag, tags: Mp3Tags): Blob {
  const { version } = read;
  const frames: Frame[] = [];
  for (const { field, ids } of FIELDS) {
    const value = tags[field].trim();
    if (!value) continue;
    const id = field === "year" && version === 4 ? "TDRC" : ids[0];
    const { encoding, bytes } = encodeText(value, version);
    frames.push({ id, flags: 0, data: join([[encoding], bytes]) });
  }
  const comment = tags.comment.trim();
  if (comment) {
    const { encoding, bytes, end } = encodeText(comment, version);
    const heading = encoding === 1 ? [0xff, 0xfe, ...end] : end;
    frames.push({ id: "COMM", flags: 0, data: join([[encoding], ascii("eng"), heading, bytes]) });
  }
  if (tags.cover) {
    const { mime, bytes } = tags.cover;
    // 3 is "front cover".
    frames.push({ id: "APIC", flags: 0, data: join([[0], ascii(mime), [0, 3, 0], bytes]) });
  }
  const body = join([...frames, ...read.others].map((f) => frameBytes(f, version)));
  const sound = file.slice(read.from, read.to);
  if (body.length === 0) return new Blob([sound], { type: "audio/mpeg" });
  const n = body.length;
  if (n >= 1 << 28) throw new Error("The cover picture is too big for an MP3 tag. Use one under 200 MB.");
  const header = [0x49, 0x44, 0x33, version, 0, 0, (n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
  return new Blob([Uint8Array.from(header), body as BlobPart, sound], { type: "audio/mpeg" });
}

/** An MP3 frame starts with eleven set bits, and is not layer "reserved". */
export async function looksLikeMp3(file: Blob, from: number): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(from, from + 8192).arrayBuffer());
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0 && (bytes[i + 1] & 0x06) !== 0 && bytes[i + 2] >> 4 !== 15) {
      return true;
    }
  }
  return false;
}
