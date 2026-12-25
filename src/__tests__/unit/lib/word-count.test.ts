import { describe, expect, it } from "vitest";
import { countText } from "@/lib/tools/word-count";

describe("countText", () => {
  it("counts plain text", () => {
    expect(countText("One two. Three!\n\nFour five?")).toMatchObject({
      characters: 27,
      charactersNoSpaces: 22,
      words: 5,
      sentences: 3,
      paragraphs: 2,
    });
  });

  it("counts an emoji or an accented letter as one character", () => {
    expect(countText("👨‍👩‍👧 hi").characters).toBe(4);
    expect(countText("e\u0301a").characters).toBe(2);
  });

  it("counts words and sentences in text written without spaces", () => {
    const japanese = countText("私は学生です。あなたは先生です。");
    expect(japanese.words).toBeGreaterThan(5);
    expect(japanese.sentences).toBe(2);
  });

  it("counts nothing in an empty box", () => {
    expect(countText("  \n ")).toMatchObject({ words: 0, sentences: 0, paragraphs: 0 });
  });

  it("does not split a number at its decimal point", () => {
    expect(countText("Version 3.5 is out.").sentences).toBe(1);
  });

  it("ends a sentence at the closing quote or bracket after its full stop", () => {
    expect(countText('He said "Go." (She went.) “Fine.”').sentences).toBe(3);
  });
});
