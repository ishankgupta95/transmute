import { describe, expect, it } from "vitest";
import { plainError } from "@/lib/utils/plain-error";

describe("plainError", () => {
  it.each([
    ["Invalid string length", /too long for a browser/],
    ["Cannot create a string longer than 0x1fffffe8 characters", /too long for a browser/],
    ["Array buffer allocation failed", /ran out of memory/],
    ["Invalid array length", /ran out of memory/],
    ["The requested file could not be read, typically due to permission problems", /Choose it again/],
  ])("translates %s", (raw, plain) => {
    expect(plainError(raw)).toMatch(plain);
  });

  it("leaves this app's own sentences alone", () => {
    const own = "This PDF is password protected. Unlock it first, then try again.";
    expect(plainError(own)).toBe(own);
    const long = `Ran out of memory. ${"A browser tab can hold about 1795 MB in one file. ".repeat(4)}`;
    expect(plainError(long)).toBe(long);
  });
});
