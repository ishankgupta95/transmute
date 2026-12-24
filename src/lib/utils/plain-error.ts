/**
 * The browser's own words for running out of room, said plainly.
 *
 * Every tool prints the message it caught, and these four come from the engine
 * rather than from this app, so no tool has a sentence for them.
 */
const PLAIN: readonly [RegExp, string][] = [
  [
    /invalid string length|cannot create a string longer/i,
    "The result is too long for a browser to hold as text (the limit is about 500 MB). Split the file and do it in parts.",
  ],
  [
    /array buffer allocation failed|invalid array (buffer )?length|out of memory/i,
    "This browser tab ran out of memory. Close other tabs or use a smaller file, then try again.",
  ],
  [
    /requested file could not be read/i,
    "The browser could not read this file. It may have been moved, renamed or changed since you chose it. Choose it again.",
  ],
];

export function plainError(message: string): string {
  // A message this app wrote already says what to do, and says it at length.
  if (message.length > 160) return message;
  return PLAIN.find(([pattern]) => pattern.test(message))?.[1] ?? message;
}
