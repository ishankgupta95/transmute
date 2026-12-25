"use client";

import { useCallback, useState } from "react";
import { DropZone } from "@/components/tools/DropZone";
import { CanvasStage } from "@/components/tools/ToolCanvas";
import { ToolControl, ToolControlGroup } from "@/components/tools/ToolControls";
import { FIELD_CLASS, ToolButton, ToolHint, ToolScreen } from "@/components/tools/ToolScreen";
import { STAGE_GROW } from "@/components/workspace/shared";
import { useFileProcessor, type FileProcessorContext } from "@/hooks/useFileProcessor";
import { useLatestRun } from "@/hooks/useLatestRun";
import { cn } from "@/lib/utils/cn";
import { formatFileSize } from "@/lib/utils/file-helpers";

type Mode = "lock" | "unlock";

export function EncryptFileUI() {
  const [file, setFile] = useState<File | null>(null);
  /** Read from the file itself, so nobody has to say which way it goes. */
  const [mode, setMode] = useState<Mode>("lock");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [visible, setVisible] = useState(false);
  const latest = useLatestRun();

  const processFn = useCallback(
    async (f: File, run: { mode: Mode; password: string }, ctx: FileProcessorContext) => {
      const { lockFile, LOCKED_EXTENSION, unlockFile } = await import("@/lib/tools/file-lock");
      const done =
        run.mode === "lock"
          ? { blob: await lockFile(f, run.password, ctx), name: `${f.name}${LOCKED_EXTENSION}` }
          : await unlockFile(f, run.password, ctx);
      return { blob: done.blob, fileName: done.name, originalSize: f.size, newSize: done.blob.size };
    },
    [],
  );
  const { status, result, error, progress, process, cancel, reset } = useFileProcessor(processFn);

  const start = useCallback(
    async (f: File | null) => {
      const isCurrent = latest.start();
      reset();
      setPassword("");
      setAgain("");
      setFile(null);
      if (!f) return;
      const { isLockedFile } = await import("@/lib/tools/file-lock");
      const locked = await isLockedFile(f).catch(() => false);
      if (!isCurrent()) return;
      setMode(locked ? "unlock" : "lock");
      setFile(f);
    },
    [latest, reset],
  );

  if (!file) {
    return <DropZone onFiles={([f]) => f && void start(f)} label="Drop a file to lock, or a locked file to open" />;
  }

  const busy = status === "processing";
  const locking = mode === "lock";
  const mismatch = locking && again !== "" && again !== password;
  const ready = password !== "" && (!locking || again === password);
  const run = () => {
    if (ready && !busy && !result) process(file, { mode, password });
  };
  const type = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (result || error) reset();
    setter(e.target.value);
  };
  const field = (label: string, value: string, setter: (v: string) => void) => (
    <label className="flex flex-col gap-1.5">
      <span className="font-body text-[13px] leading-[1.2] text-neutral-300">{label}</span>
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={type(setter)}
        onKeyDown={(e) => e.key === "Enter" && run()}
        disabled={busy}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={FIELD_CLASS}
      />
    </label>
  );

  return (
    <ToolScreen
      title={file.name}
      meta={formatFileSize(file.size)}
      trailing={locking ? "NOT LOCKED" : "LOCKED"}
      stage={
        <CanvasStage className={cn(STAGE_GROW, "flex min-h-[220px] flex-col items-center justify-center gap-2 p-6 text-center")}>
          <span className="max-w-full font-body text-[16px] break-words text-text-primary">
            {result ? result.fileName : file.name}
          </span>
          <span className="max-w-md font-body text-[13px] leading-[1.5] text-text-muted">
            {result
              ? locking
                ? "Locked. Whoever gets this file opens it on this same page with the password."
                : "Opened. The contents are exactly what was locked."
              : locking
                ? "The contents and the file's name will be unreadable without the password."
                : "Type the password it was locked with."}
          </span>
        </CanvasStage>
      }
      stats={[
        { label: "IN", value: formatFileSize(file.size), tone: "neutral" },
        { label: "OUT", value: result ? formatFileSize(result.newSize) : "—", tone: "ok" },
        { label: "METHOD", value: "AES-256-GCM", tone: "neutral" },
      ]}
      status={status}
      result={result}
      error={error}
      progress={progress}
      action={locking ? "Encrypt file" : "Decrypt file"}
      phase={locking ? "ENCRYPTING" : "DECRYPTING"}
      blocked={!ready}
      notices={[
        locking && !result && "Nobody can open the file if the password is lost. There is no reset, here or anywhere else.",
      ]}
      onRun={run}
      onCancel={cancel}
      onReset={() => void start(null)}
    >
      <ToolControlGroup>
        <ToolControl label="PASSWORD">
          {field("Password", password, setPassword)}
          {locking && field("Type it again", again, setAgain)}
          {mismatch && (
            <span role="status" className="font-body text-[12px] text-error">
              The two passwords are different.
            </span>
          )}
          <div className="flex">
            <ToolButton onClick={() => setVisible((v) => !v)}>
              {visible ? "Hide password" : "Show password"}
            </ToolButton>
          </div>
          {locking && (
            <ToolHint>
              A few random words are hard to guess and easy to type. Send the password a different way from the file.
            </ToolHint>
          )}
        </ToolControl>
      </ToolControlGroup>
    </ToolScreen>
  );
}
