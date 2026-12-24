"use client";

import type { ComponentType } from "react";
import { useIsClient } from "@/hooks/useIsClient";

/**
 * Hold a tool back until the page is live, while its code loads early.
 *
 * `next/dynamic` with `ssr: false` does the first half but emits no preload, so
 * the browser learned which chunk a tool needs only after every other script
 * had run. Without that flag Next puts the chunk in the page's HTML — and this
 * keeps the tool itself out of it, because a file picked before React is
 * listening would be lost.
 */
export function clientOnly<P extends object>(Tool: ComponentType<P>): ComponentType<P> {
  return function ClientOnly(props: P) {
    return useIsClient() ? <Tool {...props} /> : null;
  };
}
