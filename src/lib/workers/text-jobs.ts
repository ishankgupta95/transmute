import { tryCsvToJson } from "@/lib/tools/csv-to-json";
import { compareJson } from "@/lib/tools/json-compare";
import { jsonToCsv } from "@/lib/tools/json-to-csv";
import { diffTexts } from "@/lib/tools/text-diff";
import { rewriteJson } from "@/lib/tools/json-format";
import { convertLineEndings, sortDedupeLines } from "@/lib/tools/line-tools";
import { convertTable } from "@/lib/tools/markdown-table";
import { toSheets } from "@/lib/tools/xlsx-write";
import { convertYamlJson, tryFormatYaml } from "@/lib/tools/yaml-tools";

/**
 * Text conversions that can take long enough on a big input to freeze the page.
 * Each is a pure `(text, options)` function whose result survives a structured
 * clone, and each reports its own failure in the result: a worker can only send
 * an error's message back, which would lose the line and column.
 *
 * The page never imports this file (types only), so a tool still loads just its
 * own converter.
 */
export const TEXT_JOBS = {
  compareJson,
  convertLineEndings,
  convertTable,
  convertYamlJson,
  diffTexts,
  jsonToCsv,
  rewriteJson,
  sortDedupeLines,
  toSheets,
  tryCsvToJson,
  tryFormatYaml,
};

export type TextJobs = typeof TEXT_JOBS;
export type TextJobName = keyof TextJobs;
