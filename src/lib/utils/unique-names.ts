/**
 * The same names in the same order, with repeats told apart: `a.jpg`, `a (2).jpg`,
 * the way a browser names a second download. Paths keep their folders.
 *
 * Every ZIP this site writes goes through here, because JSZip's `file()`
 * silently REPLACES an existing entry. `IMG_1.heic` and `IMG_1.jpg` both
 * convert to `IMG_1.webp`, and one of the two photos used to vanish.
 */
export function uniqueNames(paths: string[]): string[] {
  const used = new Set<string>();
  return paths.map((path) => {
    if (!used.has(path)) {
      used.add(path);
      return path;
    }
    const dot = path.lastIndexOf(".");
    const slash = path.lastIndexOf("/");
    const cut = dot > slash + 1 ? dot : path.length;
    const stem = path.slice(0, cut);
    const ext = path.slice(cut);
    for (let n = 2; ; n++) {
      const candidate = `${stem} (${n})${ext}`;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
  });
}
