"use client";

import dynamic from "next/dynamic";
import { clientOnly } from "./client-only";

const MarkdownToPdfUI = dynamic(
  () => import("./MarkdownToPdfUI").then((m) => ({ default: clientOnly(m.MarkdownToPdfUI) })),
  { loading: () => null },
);

export function MarkdownToPdfClient() {
  return <MarkdownToPdfUI />;
}
