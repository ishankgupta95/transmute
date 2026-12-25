"use client";

import Link from "next/link";
import type { RecentOutput } from "@/lib/utils/recent-outputs";
import { getWorkspaceTool } from "@/data/workspace";
import { formatFileSize } from "@/lib/utils/file-helpers";
import { cn } from "@/lib/utils/cn";

/** One saved file. Looks its tool up in the registry, hence its own chunk. */
export function RecentEntry({
  output,
  onPickTool,
}: {
  output: RecentOutput;
  onPickTool?: (slug: string) => void;
}) {
  const known = getWorkspaceTool(output.slug);
  const body = (
    <>
      <span className="max-w-[150px] truncate font-nocturne text-[12.5px] leading-[1.3] text-nocturne-neutral-300">
        {output.name}
      </span>
      <span className="font-nocturne-mono text-[11px] leading-none tracking-[0.04em] text-nocturne-neutral-500">
        {formatFileSize(output.bytes)} · {relativeTime(output.at)}
      </span>
    </>
  );
  /*
    Split in two on purpose. The interactive half — the pointer cursor, the
    hover tint, the focus ring — is a promise that the row can be activated,
    and the "unknown tool" branch below is a plain <span> with no handler and
    no tab stop. Wearing those styles there told a sighted user the row was
    clickable and left a focus ring that could never appear. WCAG 1.3.1.
  */
  const base =
    "flex w-full flex-col items-start gap-[3px] rounded-[7px] p-2 text-left";
  const interactive = cn(
    base,
    "cursor-pointer transition-colors duration-150 hover:bg-nocturne-text/5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-nocturne-accent",
  );

  // Entries from tools this build no longer knows are shown, not linked.
  if (!known) {
    return <span className={base}>{body}</span>;
  }
  if (onPickTool) {
    return (
      <button type="button" onClick={() => onPickTool(output.slug)} className={interactive}>
        {body}
      </button>
    );
  }
  return (
    <Link href={`/${output.slug}`} className={interactive}>
      {body}
    </Link>
  );
}

function relativeTime(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return "JUST NOW";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}M AGO`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}H AGO`;
  return `${Math.round(hours / 24)}D AGO`;
}
