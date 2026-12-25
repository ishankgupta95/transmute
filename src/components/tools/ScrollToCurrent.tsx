"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A scrolling list that opens with its current item in view. Moves only its
 * own scroller: `scrollIntoView` would drag the page along with it.
 */
export function ScrollToCurrent({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = ref.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !current) return;
    const top = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top + current.offsetHeight > list.clientHeight) {
      list.scrollTop += top - (list.clientHeight - current.offsetHeight) / 2;
    }
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
