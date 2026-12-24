import { useEffect, useState } from "react";

/**
 * Load a module once `when` turns true, and hand it back when it arrives.
 *
 * For extras around a page rather than the page itself: a failed download
 * leaves the extra missing and is tried again next time, where `React.lazy`
 * would throw and take the whole page down with it.
 */
export function useLazyModule<T>(load: () => Promise<T>, when: boolean): T | null {
  const [loaded, setLoaded] = useState<{ module: T } | null>(null);
  useEffect(() => {
    if (!when || loaded) return;
    let live = true;
    load().then(
      (module) => live && setLoaded({ module }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [load, loaded, when]);
  return loaded?.module ?? null;
}
