export interface TextCounts {
  characters: number;
  charactersNoSpaces: number;
  words: number;
  sentences: number;
  paragraphs: number;
  readingTime: string;
}

/** Scripts written without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Anything that can make one visible character out of several code units. */
const COMPOSED = /[\uD800-\uDFFF\u200D\uFE0F]|\p{M}/u;

const words = new Intl.Segmenter(undefined, { granularity: "word" });
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Characters as a reader sees them: an emoji or an accented letter is one. */
function countCharacters(text: string): number {
  if (!COMPOSED.test(text)) return text.length;
  let n = 0;
  for (const _ of graphemes.segment(text)) n++;
  return n;
}

function countWords(text: string): number {
  if (!UNSPACED.test(text)) return text.match(/\S+/g)?.length ?? 0;
  let n = 0;
  for (const part of words.segment(text)) if (part.isWordLike) n++;
  return n;
}

export function countText(text: string): TextCounts {
  const wordCount = countWords(text);
  const some = wordCount > 0 ? 1 : 0;
  const minutes = Math.ceil(wordCount / 225);
  return {
    characters: countCharacters(text),
    charactersNoSpaces: countCharacters(text.replace(/\s/g, "")),
    words: wordCount,
    sentences: text.match(/[.!?…]+["'”’»)\]]*(?=\s|$)|[。！？]+/g)?.length || some,
    paragraphs: text.split(/\n\s*\n/).filter((p) => p.trim()).length || some,
    readingTime: minutes < 1 ? "< 1 min" : `${minutes} min`,
  };
}
