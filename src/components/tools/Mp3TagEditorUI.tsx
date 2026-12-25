"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { FIELD_CLASS, ToolButton, ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW } from "@/components/workspace/shared";
import { toolLimits } from "@/data/tool-limits";
import { useFileProcessor } from "@/hooks/useFileProcessor";
import { useLatestRun } from "@/hooks/useLatestRun";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import type { Mp3Cover, Mp3Tags, ReadTag } from "@/lib/tools/id3";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

const FIELDS: readonly { key: Exclude<keyof Mp3Tags, "cover">; label: string; wide?: boolean }[] = [
  { key: "title", label: "Title", wide: true },
  { key: "artist", label: "Artist", wide: true },
  { key: "album", label: "Album", wide: true },
  { key: "albumArtist", label: "Album artist", wide: true },
  { key: "year", label: "Year" },
  { key: "track", label: "Track" },
  { key: "genre", label: "Genre", wide: true },
  { key: "comment", label: "Comment", wide: true },
];

export function Mp3TagEditorUI() {
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<ReadTag | null>(null);
  const [tags, setTags] = useState<Mp3Tags | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const url = useObjectUrl(file);
  const latest = useLatestRun();
  const pickerRef = useRef<HTMLInputElement>(null);

  const processFn = useCallback(async (f: File, next: { read: ReadTag; tags: Mp3Tags }) => {
    const { writeMp3Tags } = await import("@/lib/tools/id3");
    const blob = writeMp3Tags(f, next.read, next.tags);
    return { blob, fileName: f.name, originalSize: f.size, newSize: blob.size };
  }, []);
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);

  const start = useCallback(
    async (f: File | null) => {
      const isCurrent = latest.start();
      reset();
      setFile(f);
      setRead(null);
      setTags(null);
      setProblem(null);
      if (!f) return;
      try {
        const { looksLikeMp3, readMp3Tags } = await import("@/lib/tools/id3");
        const found = await readMp3Tags(f);
        if (!(await looksLikeMp3(f, found.from))) {
          throw new Error("This is not an MP3. Convert it to MP3 first, then edit its tags here.");
        }
        if (!isCurrent()) return;
        setRead(found);
        setTags(found.tags);
      } catch (err) {
        if (isCurrent()) setProblem(err instanceof Error ? err.message : "The tags could not be read.");
      }
    },
    [latest, reset],
  );

  const edit = (patch: Partial<Mp3Tags>) => {
    if (result || error) reset();
    setProblem(null);
    setTags((t) => t && { ...t, ...patch });
  };

  const pickCover = async (chosen: File | undefined) => {
    if (!chosen) return;
    const bytes = new Uint8Array(await chosen.arrayBuffer());
    const png = bytes[0] === 0x89 && bytes[1] === 0x50;
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!png && !jpeg) {
      setProblem("Cover pictures in MP3s are JPG or PNG. Convert this one first.");
      return;
    }
    edit({ cover: { mime: png ? "image/png" : "image/jpeg", bytes } });
  };

  if (!file) {
    return (
      <DropZone
        accept=".mp3"
        practicalLimitNote={toolLimits["mp3-tag-editor"].practicalLimitNote}
        onFiles={([f]) => f && void start(f)}
        label="Drop an MP3 to edit its tags"
      />
    );
  }

  const changed = !!read && !!tags && (Object.keys(tags) as (keyof Mp3Tags)[]).some((k) => tags[k] !== read.tags[k]);

  return (
    <ToolScreen
      title={file.name}
      meta={formatFileSize(file.size)}
      trailing={result ? "SAVED" : changed ? "EDITED" : undefined}
      stage={
        <>
          <CanvasStage className={cn(STAGE_GROW, "flex min-h-[200px] items-center justify-center")}>
            {tags?.cover ? (
              <Cover cover={tags.cover} />
            ) : (
              <span className="font-mono text-[12px] text-text-muted">{tags ? "No cover picture" : ""}</span>
            )}
          </CanvasStage>
          {url && <audio src={url} controls className="h-10 w-full shrink-0" />}
        </>
      }
      stats={[
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
        { label: "COVER", value: tags?.cover ? formatFileSize(tags.cover.bytes.length) : "—", tone: "neutral" },
      ]}
      status={status}
      result={result}
      error={problem ?? error}
      progress={progress}
      action="Save tags"
      phase="SAVING"
      blocked={!changed}
      onRun={() => read && tags && process(file, { read, tags })}
      onCancel={cancel}
      onReset={() => void start(null)}
    >
      {tags && (
        <ToolControlGroup>
          <div className="grid grid-cols-2 gap-2.5">
            {FIELDS.map(({ key, label, wide }) => (
              <label key={key} className={cn("flex min-w-0 flex-col gap-1.5", wide && "col-span-2")}>
                <span className="font-body text-[13px] leading-[1.2] text-neutral-300">{label}</span>
                <input
                  type="text"
                  value={tags[key]}
                  onChange={(e) => edit({ [key]: e.target.value })}
                  className={FIELD_CLASS}
                />
              </label>
            ))}
          </div>
          <ToolControl label="COVER PICTURE">
            <input
              ref={pickerRef}
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              tabIndex={-1}
              aria-label="Cover picture file"
              onChange={(e) => {
                void pickCover(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="flex gap-2">
              <ToolButton onClick={() => pickerRef.current?.click()}>
                {tags.cover ? "Change picture" : "Add picture"}
              </ToolButton>
              {tags.cover && <ToolButton onClick={() => edit({ cover: null })}>Remove picture</ToolButton>}
            </div>
          </ToolControl>
          <ToolHint>Only the tags change. The sound is copied exactly as it is.</ToolHint>
        </ToolControlGroup>
      )}
    </ToolScreen>
  );
}

function Cover({ cover }: { cover: Mp3Cover }) {
  const blob = useMemo(() => new Blob([cover.bytes as BlobPart], { type: cover.mime }), [cover]);
  const url = useObjectUrl(blob);
  if (!url) return null;
  /* eslint-disable-next-line @next/next/no-img-element -- blob: URL */
  return <img src={url} alt="Cover" className="max-h-full max-w-full object-contain" />;
}
