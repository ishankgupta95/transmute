/** LEAF MODULE: the page draws with this, and the engine runs it. */

/**
 * How loud the recording is `at` seconds in, 0–1. A quarter sine: it leaves
 * and reaches full volume gently, where a straight line has an audible corner.
 */
export function fadeGain(at: number, length: number, fadeIn: number, fadeOut: number): number {
  const ease = (part: number) => Math.sin((Math.min(1, Math.max(0, part)) * Math.PI) / 2);
  const inPart = fadeIn > 0 ? ease(at / fadeIn) : 1;
  const outPart = fadeOut > 0 ? ease((length - at) / fadeOut) : 1;
  return inPart * outPart;
}
