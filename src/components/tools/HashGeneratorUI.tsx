"use client";

import { useCallback, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { ErrorMessage } from "@/components/tools/ErrorMessage";
import { ProgressBar } from "@/components/tools/ProgressBar";
import {
  ToolAside,
  ToolAsideSection,
  ToolChoice,
  ToolOutput,
} from "@/components/tools/ToolAside";
import {
  CanvasFootnote,
  CanvasHeader,
  GenList,
  lineCount,
  TEXT_PANE_BODY,
  TextPane,
  TextPanes,
} from "@/components/tools/ToolCanvas";
import type { Hashes } from "@/lib/tools/hash-digest";
import { computeHashesGuarded } from "@/lib/workers/hash-client";
import { CANVAS_COLUMN } from "@/components/workspace/shared";
import { useCopied } from "@/hooks/useCopied";
import { formatFileSize } from "@/lib/utils/file-helpers";

const ALGOS = ["md5", "sha1", "sha256", "sha512"] as const;

/*
  ⚠ NO `practicalLimitNote` PROP ON THE ZONE, and that is now the honest state
  rather than an oversight. This arm used to read the whole file into one
  ArrayBuffer, so the zone could not print the absolute "No size limit" and took
  its sentence off the registry instead. Since 2026-09-13 the digests come off
  `blob.stream()` and there is no allocation to cap, so "No size limit" is true
  again — and the registry field it used to read is gone, which
  `size-claims.test.ts` checks in both directions.
*/

export function HashGeneratorUI() {
  const [mode, setMode] = useState<"text" | "file">("text");
  const [input, setInput] = useState("");
  const [fileName, setFileName] = useState("");
  const [hashes, setHashes] = useState<Hashes | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopied<string>();

  /*
    Text mode fires a run per keystroke, so an earlier, slower run can land
    after a later one and leave digests of text the user has already replaced.
    A monotonic id makes the last run the only one allowed to write.
  */
  const runIdRef = useRef(0);

  const run = useCallback(async (data: Blob) => {
    const id = ++runIdRef.current;
    setProgress(0);
    try {
      const result = await computeHashesGuarded(data, (pct) => {
        if (runIdRef.current === id) setProgress(pct);
      });
      if (runIdRef.current !== id) return;
      setHashes(result);
    } catch (err) {
      if (runIdRef.current === id) {
        setError(err instanceof Error ? err.message : "Could not compute the hashes");
      }
    } finally {
      if (runIdRef.current === id) setProgress(null);
    }
  }, []);

  const handleTextChange = useCallback(
    async (text: string) => {
      setInput(text);
      setHashes(null);
      setError(null);
      if (!text) {
        // Bump the id so an in-flight run cannot repopulate an empty input.
        runIdRef.current++;
        setProgress(null);
        return;
      }
      // A Blob for the text box too, so the typed input and a dropped file
      // travel the same path and are hashed by the same code.
      await run(new Blob([text]));
    },
    [run],
  );

  const handleFiles = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setFileName(f.name);
      setHashes(null);
      setError(null);
      /*
        The FILE is handed over, not its bytes. This used to be
        `await f.arrayBuffer()` — one allocation of the WHOLE file, which past
        the renderer's single-buffer wall REJECTS rather than resolving short,
        and which needed a `catch` here to tell the user a large file "does not
        load". Since 2026-09-13 the digests are computed off `blob.stream()`,
        so nothing is materialised and that failure no longer exists. The run
        token still guards a slow hash from writing its result over a file the
        user has since replaced.
      */
      await run(f);
    },
    [run],
  );

  const handleCopy = useCallback(
    (algo: string, value: string) => {
      void copy(value, algo);
    },
    [copy],
  );

  const hashing = progress !== null;

  return (
    <>
      {/* ── Canvas: the source, then every digest ──────────── */}
      <div className={CANVAS_COLUMN}>
        {mode === "text" ? (
          <TextPanes columns={1}>
            <TextPane
              label="Input Text"
              lines={lineCount(input)}
              size={formatFileSize(new Blob([input]).size)}
            >
              <textarea
                value={input}
                onChange={(e) => handleTextChange(e.target.value)}
                placeholder="Enter text to hash..."
                aria-label="Input text"
                className={TEXT_PANE_BODY}
              />
            </TextPane>
          </TextPanes>
        ) : (
          <>
            {/* The zone stays mounted, as it does in the sibling Base64 tool:
                swapping it for a header made hashing a SECOND file impossible
                without toggling the INPUT chip to Text and back. */}
            <DropZone
              accept="*/*"
              onFiles={handleFiles}
              acceptLabel="any file"
              compact={fileName !== null}
              label={fileName ? "Hash another file" : undefined}
            />
            {error && <ErrorMessage message={error} />}
            {fileName && (
              <CanvasHeader
                file={fileName}
                meta={hashing ? "HASHING…" : hashes ? "HASHED" : "WAITING"}
                trailing={hashes ? "4 DIGESTS" : undefined}
              />
            )}
          </>
        )}

        {hashing && <ProgressBar progress={progress} label="Hashing" />}

        {hashes && (
          <>
            <GenList
              rows={ALGOS.map((algo) => ({
                value: hashes[algo],
                meta: algo.replace("sha", "SHA-").toUpperCase(),
              }))}
              copiedIndex={
                copied ? ALGOS.indexOf(copied as (typeof ALGOS)[number]) : null
              }
              onCopy={(value, i) => handleCopy(ALGOS[i], value)}
            />
            <CanvasFootnote>Computed in this tab · SubtleCrypto · nothing uploaded</CanvasFootnote>
          </>
        )}
      </div>

      <ToolAside>
        <ToolAsideSection label="INPUT">
          <ToolChoice
            label="Input mode"
            fill
            value={mode}
            onChange={(m) => {
              runIdRef.current++;
              setMode(m);
              setHashes(null);
              setInput("");
              setFileName("");
              setProgress(null);
              setError(null);
            }}
            options={[
              { value: "text" as const, label: "Text" },
              { value: "file" as const, label: "File" },
            ]}
          />
          <span className="font-body text-[12px] leading-[1.5] text-text-muted">
            Hashes recompute as you type — there is nothing to run.
          </span>
        </ToolAsideSection>

        <ToolAsideSection label="OUTPUT">
          <ToolOutput
            rows={[
              ["Algorithms", "4"],
              ["Source", mode === "file" ? (fileName ? "File" : "—") : input ? "Text" : "—"],
              ["State", hashing ? "Hashing" : hashes ? "Hashed" : "Waiting"],
            ]}
          />
        </ToolAsideSection>
      </ToolAside>
    </>
  );
}
