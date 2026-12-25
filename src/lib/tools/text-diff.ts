import { diffLines, diffWords } from "diff";

/** The chips name the granularity, which is all this setting changes. */
export type DiffMode = "words" | "lines";

export interface DiffPart {
  value: string;
  added: boolean;
  removed: boolean;
}

/**
 * `ignoreNewlineAtEof`: jsdiff keeps each line's "\n" in its token, so without
 * it an untouched last line shows as removed and re-added when more text
 * follows it. The cost is that texts differing ONLY by a final newline compare
 * equal, the usual behaviour for a pasted-text diff.
 */
export function diffTexts(
  left: string,
  { right, mode }: { right: string; mode: DiffMode },
): DiffPart[] {
  const parts =
    mode === "lines"
      ? diffLines(left, right, { ignoreNewlineAtEof: true })
      : diffWords(left, right);
  return parts.map(({ value, added, removed }) => ({ value, added: !!added, removed: !!removed }));
}
