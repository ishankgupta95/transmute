// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMPTY_TAGS, looksLikeMp3, readMp3Tags, writeMp3Tags, type Mp3Tags } from "@/lib/tools/id3";

const SOUND = new Uint8Array(4000).map((_, i) => (i < 4 ? [0xff, 0xfb, 0x90, 0x00][i] : (i * 7) & 0x7f));
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));
const syncsafe = (n: number) => Uint8Array.of((n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127);
const plain = (n: number) => Uint8Array.of(n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255);
const tag = (version: number, body: Uint8Array) =>
  join(ascii("ID3"), Uint8Array.of(version, 0, 0), syncsafe(body.length), body);
const frame = (version: number, id: string, data: Uint8Array) =>
  version === 2
    ? join(ascii(id), plain(data.length).subarray(1), data)
    : join(ascii(id), version === 4 ? syncsafe(data.length) : plain(data.length), Uint8Array.of(0, 0), data);
const latin = (s: string) => join(Uint8Array.of(0), ascii(s));
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const blob = (...parts: Uint8Array[]) => new Blob([join(...parts) as BlobPart]);

const FULL: Mp3Tags = {
  ...EMPTY_TAGS,
  title: "Zoë नमस्ते 🎵",
  artist: "The Artist",
  album: "Album",
  albumArtist: "Various",
  year: "2024",
  track: "3/12",
  genre: "Jazz",
  comment: "Notes",
  cover: { mime: "image/png", bytes: Uint8Array.of(137, 80, 78, 71, 0, 0xff, 0xe0, 1) },
};

describe("writing and reading MP3 tags", () => {
  it("round-trips every field, in any language, with the cover", async () => {
    const file = blob(SOUND);
    const out = writeMp3Tags(file, await readMp3Tags(file), FULL);
    expect((await readMp3Tags(out)).tags).toEqual(FULL);
  });

  it("copies the sound byte for byte", async () => {
    const file = blob(tag(3, frame(3, "TIT2", latin("Old"))), SOUND);
    const out = writeMp3Tags(file, await readMp3Tags(file), FULL);
    const all = await bytesOf(out);
    const { from } = await readMp3Tags(out);
    expect(all.subarray(from, from + SOUND.length)).toEqual(SOUND);
    expect(all.length).toBe(from + SOUND.length);
  });

  it("copies a real MP3's sound byte for byte", async () => {
    const source = new Uint8Array(readFileSync("src/__tests__/fixtures/samples/sample-audio.mp3"));
    const file = new Blob([source]);
    const before = await readMp3Tags(file);
    const out = writeMp3Tags(file, before, FULL);
    const after = await readMp3Tags(out);
    expect((await bytesOf(out)).subarray(after.from)).toEqual(source.subarray(before.from));
    expect(await looksLikeMp3(out, after.from)).toBe(true);
  });

  it.each([3, 4] as const)("reads version 2.%i and keeps that version", async (version) => {
    const file = blob(tag(version, frame(version, "TIT2", latin("Caf\xe9"))), SOUND);
    const read = await readMp3Tags(file);
    expect(read.tags.title).toBe("Café");
    const out = await bytesOf(writeMp3Tags(file, read, { ...read.tags, title: "New" }));
    expect(out[3]).toBe(version);
  });

  it("reads the three-letter names of version 2.2", async () => {
    const file = blob(tag(2, join(frame(2, "TT2", latin("Two")), frame(2, "TP1", latin("Two two")))), SOUND);
    expect((await readMp3Tags(file)).tags).toMatchObject({ title: "Two", artist: "Two two" });
  });

  it("reads the 1990s tag at the end of the file, and drops it on saving", async () => {
    const old = new Uint8Array(128);
    old.set(ascii("TAG"));
    old.set(ascii("Old title"), 3);
    old.set(ascii("Old artist"), 33);
    old.set(ascii("1997"), 93);
    old[127] = 8;
    const file = blob(SOUND, old);
    const read = await readMp3Tags(file);
    expect(read.tags).toMatchObject({ title: "Old title", artist: "Old artist", year: "1997", genre: "Jazz" });
    const out = writeMp3Tags(file, read, read.tags);
    const after = await readMp3Tags(out);
    expect((await bytesOf(out)).subarray(after.from)).toEqual(SOUND);
  });

  it("keeps what it has no field for", async () => {
    const rating = join(ascii("me@x\0"), Uint8Array.of(196, 0, 0, 0, 9));
    const file = blob(tag(3, join(frame(3, "POPM", rating), frame(3, "TIT2", latin("A")))), SOUND);
    const out = writeMp3Tags(file, await readMp3Tags(file), { ...EMPTY_TAGS, title: "B" });
    const kept = (await readMp3Tags(out)).others.find((f) => f.id === "POPM");
    expect(kept?.data).toEqual(rating);
  });

  it("removes a field that was emptied", async () => {
    const file = blob(tag(3, frame(3, "TIT2", latin("Gone"))), SOUND);
    const out = writeMp3Tags(file, await readMp3Tags(file), EMPTY_TAGS);
    expect((await readMp3Tags(out)).tags).toEqual(EMPTY_TAGS);
  });

  it("knows a file that is not an MP3", async () => {
    expect(await looksLikeMp3(blob(ascii("RIFF this is text, not sound")), 0)).toBe(false);
    expect(await looksLikeMp3(blob(SOUND), 0)).toBe(true);
  });
});
