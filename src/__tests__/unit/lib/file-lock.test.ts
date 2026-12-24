// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isLockedFile, lockFile, LOCK_ROUNDS, unlockFile, WRONG_PASSWORD } from "@/lib/tools/file-lock";

/** Few rounds, so the tests are quick. The count is stored in the file. */
const ROUNDS = 1_000;
const MIB = 1024 * 1024;
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const fill = (n: number) => new Uint8Array(n).map((_, i) => (i * 31 + (i >> 8)) & 255);
const fileOf = (bytes: Uint8Array, name = "résumé final.pdf") => new File([bytes as BlobPart], name);
const lock = async (bytes: Uint8Array, password = "correct horse") =>
  bytesOf(await lockFile(fileOf(bytes), password, {}, ROUNDS));
/** Where the first contents piece starts. */
const contentsAt = (b: Uint8Array) => 39 + new DataView(b.buffer, b.byteOffset).getUint32(35);

describe("locking a file", () => {
  it.each([0, 1, 5000, MIB - 1, MIB, MIB + 1, 2 * MIB + 17])("round-trips %i bytes and the name", async (size) => {
    const bytes = fill(size);
    const locked = await lock(bytes);
    const opened = await unlockFile(fileOf(locked, "x.locked"), "correct horse");
    expect(opened.name).toBe("résumé final.pdf");
    expect(Buffer.compare(Buffer.from(await bytesOf(opened.blob)), Buffer.from(bytes))).toBe(0);
  });

  it("uses 600,000 rounds unless told otherwise, and says so in the file", async () => {
    expect(LOCK_ROUNDS).toBe(600_000);
    const locked = await bytesOf(await lockFile(fileOf(fill(10)), "p"));
    expect(new DataView(locked.buffer).getUint32(8)).toBe(600_000);
  });

  it("never writes the same bytes twice, nor the name in the clear", async () => {
    const [a, b] = [await lock(fill(100)), await lock(fill(100))];
    expect(a).not.toEqual(b);
    expect(Buffer.from(a).includes(Buffer.from("final.pdf"))).toBe(false);
  });

  it("refuses the wrong password", async () => {
    const locked = await lock(fill(100));
    await expect(unlockFile(fileOf(locked), "Correct horse")).rejects.toThrow(WRONG_PASSWORD);
  });

  it("notices one changed byte anywhere", async () => {
    const locked = await lock(fill(3000));
    for (const at of [13, 30, 45, contentsAt(locked) + 5, locked.length - 1]) {
      const changed = locked.slice();
      changed[at] ^= 1;
      await expect(unlockFile(fileOf(changed), "correct horse"), `byte ${at}`).rejects.toThrow();
    }
  });

  it("notices a missing end, even when it is cut between two pieces", async () => {
    const locked = await lock(fill(2 * MIB + 50));
    const first = contentsAt(locked);
    for (const end of [first + MIB + 16, first + 2 * (MIB + 16), locked.length - 1, first]) {
      await expect(unlockFile(fileOf(locked.slice(0, end)), "correct horse"), `cut at ${end}`).rejects.toThrow();
    }
  });

  it("notices pieces in another order", async () => {
    const locked = await lock(fill(3 * MIB));
    const first = contentsAt(locked);
    const step = MIB + 16;
    const swapped = locked.slice();
    swapped.set(locked.subarray(first + step, first + 2 * step), first);
    swapped.set(locked.subarray(first, first + step), first + step);
    await expect(unlockFile(fileOf(swapped), "correct horse")).rejects.toThrow();
  });

  it("does not take a crafted round count that would hang the page", async () => {
    const locked = await lock(fill(10));
    new DataView(locked.buffer).setUint32(8, 0xffffffff);
    await expect(unlockFile(fileOf(locked), "correct horse")).rejects.toThrow();
  });

  it("tells locked files from others", async () => {
    expect(await isLockedFile(fileOf(await lock(fill(10))))).toBe(true);
    expect(await isLockedFile(fileOf(fill(500)))).toBe(false);
    expect(await isLockedFile(fileOf(new Uint8Array(0)))).toBe(false);
    await expect(unlockFile(fileOf(fill(500)), "p")).rejects.toThrow(/not locked with this tool/);
  });

  it("stops when cancelled", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(lockFile(fileOf(fill(10)), "p", { signal: stop.signal }, ROUNDS)).rejects.toThrow();
  });
});
