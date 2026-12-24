"use client";

import { useSyncExternalStore } from "react";
import {
  emptyRecentOutputs,
  readRecentOutputs,
  subscribeRecentOutputs,
} from "@/lib/utils/recent-outputs";
import { useLazyModule } from "@/hooks/useLazyModule";
import { MONO_LABEL } from "@/components/workspace/shared";

const loadEntry = () => import("./RecentOutputEntry");

/**
 * The docs' "RECENT OUTPUT" rail section — real entries from
 * lib/utils/recent-outputs.ts (recorded by triggerDownload), not seeded rows.
 * Renders nothing until the user has actually saved something.
 *
 * Mounted in both rails: the /workspace ToolRail (pass `onPickTool` so a
 * click selects the tool in place) and the tool pages' sibling-tools nav
 * (entries link to the tool's page).
 */
export function RecentOutputs({ onPickTool }: { onPickTool?: (slug: string) => void }) {
  const outputs = useSyncExternalStore(
    subscribeRecentOutputs,
    readRecentOutputs,
    emptyRecentOutputs,
  );
  // The registry behind each row is large, and most visitors have saved nothing.
  const entry = useLazyModule(loadEntry, outputs.length > 0);
  if (outputs.length === 0 || !entry) return null;

  return (
    <div className="border-t border-nocturne-divider px-3 pt-3 pb-3">
      <div className="flex items-baseline justify-between pb-[9px]">
        <span className={MONO_LABEL}>RECENT OUTPUT</span>
        <span className="font-nocturne-mono text-[9.5px] leading-none text-nocturne-neutral-500">
          THIS BROWSER
        </span>
      </div>
      <ul className="flex flex-col gap-px">
        {outputs.map((output, i) => (
          <li key={`${output.at}-${i}`}>
            <entry.RecentEntry output={output} onPickTool={onPickTool} />
          </li>
        ))}
      </ul>
    </div>
  );
}
