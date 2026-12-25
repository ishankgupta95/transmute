/**
 * Locks any file with a password, and opens it again.
 *
 * AES-256-GCM with a key made by PBKDF2-SHA-256, both from the browser's own
 * WebCrypto. The file goes through a megabyte at a time, so its size does not
 * have to fit in memory.
 *
 * THE FORMAT, so a locked file can be opened without this site:
 *
 *   0   8  "TMLOCK1\0"
 *   8   4  PBKDF2 rounds, big-endian
 *   12  16 salt
 *   28  7  nonce prefix
 *   35  4  size of the sealed name, big-endian
 *   39  …  the sealed name (piece 0), then the sealed contents (pieces 1, 2, …)
 *
 * A contents piece is 1 MiB, less for the last, and its 16-byte GCM tag. Its nonce is the
 * prefix, the piece's number (4 bytes, big-endian) and a byte that is 1 on the
 * last piece and 0 before. The first 35 bytes are the additional data of every
 * piece. The name is UTF-8, padded with zeros to at least 256 bytes.
 *
 * So a changed, cut, reordered or joined file does not open (the last-piece byte
 * is what catches a cut).
 */

const MAGIC = new TextEncoder().encode("TMLOCK1\0");
const HEADER = 35;
const PIECE = 1024 * 1024;
const TAG = 16;
/** OWASP's figure for PBKDF2-SHA-256. */
export const LOCK_ROUNDS = 600_000;
const MAX_ROUNDS = 10_000_000;
export const LOCKED_EXTENSION = ".locked";

export const WRONG_PASSWORD =
  "That password does not open this file. Check capitals and spaces. If the password is right, the file was changed or damaged after it was locked.";

interface Options {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

async function keyFrom(password: string, salt: Uint8Array, iterations: number, use: KeyUsage) {
  // The same letter can be typed as one character or two.
  const raw = new TextEncoder().encode(password.normalize("NFC"));
  const base = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    [use],
  );
}

function nonce(prefix: Uint8Array, index: number, last: boolean): Uint8Array {
  const out = new Uint8Array(12);
  out.set(prefix);
  new DataView(out.buffer).setUint32(7, index);
  out[11] = last ? 1 : 0;
  return out;
}

/** Joins finished pieces into blobs as it goes, which the browser may keep on disk. */
class Pieces {
  private blobs: Blob[] = [];
  private held: BlobPart[] = [];
  private size = 0;

  add(part: BlobPart, bytes: number): void {
    this.held.push(part);
    this.size += bytes;
    if (this.size >= 32 * PIECE) this.settle();
  }

  finish(type: string): Blob {
    this.settle();
    return new Blob(this.blobs, { type });
  }

  private settle(): void {
    if (this.held.length) this.blobs.push(new Blob(this.held));
    this.held = [];
    this.size = 0;
  }
}

export async function isLockedFile(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
  return head.length === MAGIC.length && head.every((b, i) => b === MAGIC[i]);
}

export async function lockFile(
  file: File,
  password: string,
  { onProgress, signal }: Options = {},
  rounds = LOCK_ROUNDS,
): Promise<Blob> {
  if (!password) throw new Error("Type a password first.");
  const header = new Uint8Array(HEADER);
  header.set(MAGIC);
  new DataView(header.buffer).setUint32(8, rounds);
  crypto.getRandomValues(header.subarray(12));
  const key = await keyFrom(password, header.subarray(12, 28), rounds, "encrypt");
  const seal = (data: BufferSource, index: number, last: boolean) =>
    crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce(header.subarray(28), index, last) as BufferSource, additionalData: header },
      key,
      data,
    );

  const out = new Pieces();
  out.add(header, HEADER);
  // The name is as private as the contents, so it is sealed too. It is padded,
  // so the size does not give its length away.
  const name = new TextEncoder().encode(file.name);
  const named = new Uint8Array(Math.max(256, name.length));
  named.set(name);
  const sealedName = await seal(named, 0, false);
  const nameSize = new Uint8Array(4);
  new DataView(nameSize.buffer).setUint32(0, sealedName.byteLength);
  out.add(nameSize, 4);
  out.add(sealedName, sealedName.byteLength);

  for (let index = 1, at = 0; ; index++) {
    signal?.throwIfAborted();
    const end = Math.min(file.size, at + PIECE);
    const last = end === file.size;
    const sealed = await seal(await file.slice(at, end).arrayBuffer(), index, last);
    out.add(sealed, sealed.byteLength);
    at = end;
    onProgress?.(file.size ? (at / file.size) * 100 : 100);
    if (last) return out.finish("application/octet-stream");
  }
}

export async function unlockFile(
  file: File,
  password: string,
  { onProgress, signal }: Options = {},
): Promise<{ blob: Blob; name: string }> {
  if (!(await isLockedFile(file))) {
    throw new Error("This file was not locked with this tool, so it can't be opened here.");
  }
  const damaged = "This locked file is cut short or damaged, so it can't be opened.";
  const header = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
  const sizeBytes = await file.slice(HEADER, HEADER + 4).arrayBuffer();
  if (header.length < HEADER || sizeBytes.byteLength < 4) throw new Error(damaged);
  const rounds = new DataView(header.buffer).getUint32(8);
  // A crafted file could otherwise ask for hours of work.
  if (rounds < 1 || rounds > MAX_ROUNDS) throw new Error(damaged);
  const nameSize = new DataView(sizeBytes).getUint32(0);
  const body = HEADER + 4 + nameSize;
  if (nameSize > 64 * 1024 || body + TAG > file.size) throw new Error(damaged);

  const key = await keyFrom(password, header.subarray(12, 28), rounds, "decrypt");
  const open = (data: ArrayBuffer, index: number, last: boolean) =>
    crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce(header.subarray(28), index, last) as BufferSource, additionalData: header },
      key,
      data,
    );

  let name: string;
  try {
    const named = new Uint8Array(await open(await file.slice(HEADER + 4, body).arrayBuffer(), 0, false));
    name = new TextDecoder().decode(named).replace(/\0+$/, "");
  } catch {
    throw new Error(WRONG_PASSWORD);
  }

  const out = new Pieces();
  for (let index = 1, at = body; ; index++) {
    signal?.throwIfAborted();
    const end = Math.min(file.size, at + PIECE + TAG);
    const last = end === file.size;
    const sealed = await file.slice(at, end).arrayBuffer();
    let opened: ArrayBuffer;
    try {
      opened = await open(sealed, index, last);
    } catch {
      throw new Error(damaged);
    }
    out.add(opened, opened.byteLength);
    at = end;
    onProgress?.((at / file.size) * 100);
    if (last) break;
  }
  // The name came out of a file someone may have sent, so it stays a plain name.
  const safe = name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f]/g, "") || "unlocked";
  return { blob: out.finish("application/octet-stream"), name: safe };
}
