"use client";

import { useCallback, useEffect, useState } from "react";
import { useIsClient } from "@/hooks/useIsClient";
import { useLazyModule } from "@/hooks/useLazyModule";

/** Any control anywhere can open the palette by dispatching this. */
export const OPEN_SEARCH_EVENT = "transmute:open-search";

export function openSearch() {
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
}

/**
 * `?q=` opens the palette pre-filled. The homepage's `WebSite` schema declares
 * a `SearchAction` pointing at `/?q={search_term_string}`, so this has to work
 * on a cold load from a search engine, not only via ⌘K.
 *
 * Read in the state initialiser rather than from an effect: setState in an
 * effect body is an error in this repo, and `useIsClient` holds the first
 * render at `null` anyway, so the prerendered markup can't disagree with the
 * client. `useSearchParams` would drag a Suspense boundary into the root
 * layout for a value that only ever matters in the browser.
 */
function queryFromUrl(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("q")?.trim() ?? "";
}

const loadDialog = () => import("./CommandPaletteDialog");

/** True once the page has loaded and the browser has a moment to spare. */
function usePageIsIdle(): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let handle: number | undefined;
    const wait = () => {
      handle = window.requestIdleCallback?.(() => setIdle(true), { timeout: 3000 });
      if (handle === undefined) setIdle(true);
    };
    if (document.readyState === "complete") wait();
    else window.addEventListener("load", wait, { once: true });
    return () => {
      window.removeEventListener("load", wait);
      if (handle !== undefined) window.cancelIdleCallback(handle);
    };
  }, []);
  return idle;
}

/**
 * The always-present half of the search palette: it listens, and nothing else.
 *
 * The dialog searches the whole tool registry — 33 KB gzipped — and this
 * component is in the root layout, so importing it here made every page wait
 * for the full catalogue before its own tool. It is fetched once the page is
 * idle instead, which also puts it in the offline cache, or at once if someone
 * asks for it sooner.
 */
export function CommandPalette() {
  const isClient = useIsClient();
  const [initialQuery, setInitialQuery] = useState(queryFromUrl);
  const [open, setOpen] = useState(() => initialQuery !== "");
  const idle = usePageIsIdle();
  const dialog = useLazyModule(loadDialog, open || idle);

  const close = useCallback(() => {
    setOpen(false);
    setInitialQuery("");
  }, []);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (!isClient || !open || !dialog) return null;
  return <dialog.CommandPaletteDialog initialQuery={initialQuery} onClose={close} />;
}
