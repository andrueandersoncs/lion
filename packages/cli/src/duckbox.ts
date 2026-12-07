// Generated from specs/cli/duckbox.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI DuckBox output formatter (--format box|markdown|csv|json) enforcing non-TTY pipe JSON safety (dk-c-cli-tty-pipe-script-breakage) and delegating table rendering to @lionlang/ui/duckbox.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { writeJson } from "@lionlang/core/evaluation/reading";
import { type DuckBoxRenderOptions, type DuckBoxRenderResult, type DuckBoxTableInput, inferScalarTypeName, normalizeToDuckBoxTable, renderDuckBoxTable } from "@lionlang/ui/duckbox";
import { type DuckBoxFormat, type LargeNumberMode, resolveColorEnabled, resolveOutputFormat } from "@lionlang/ui/duckbox-kernel";
import { Effect } from "effect";

export interface CliDuckBoxOptions {
  readonly ascii?: boolean | undefined;
  readonly colorOptIn?: boolean | undefined;
  readonly explicitFormat?: string | undefined;
  readonly isTty?: boolean | undefined;
  readonly largeNumberMode?: LargeNumberMode | undefined;
  readonly maxCols?: number | undefined;
  readonly maxColWidth?: number | undefined;
  readonly maxRows?: number | undefined;
  readonly maxWidth?: number | undefined;
  readonly noColor?: boolean | undefined;
  readonly showTypes?: boolean | undefined;
  readonly title?: string | undefined;
  readonly ttyOptIn?: boolean | undefined;
}

export const DUCKBOX_FORMATS: readonly DuckBoxFormat[] = ["json", "box", "markdown", "csv"];

/** Validates an explicit --format CLI flag value (json, box, markdown, csv), returning undefined when omitted. */
export const parseCliFormat = (raw?: string | undefined): DuckBoxFormat | undefined => {
  if ((raw === undefined) || (raw === "")) {
    return undefined;
  }
  const norm = (raw.trim()).toLowerCase();
  if (norm === "json") {
    return "json";
  }
  if ((norm === "box") || (norm === "duckbox")) {
    return "box";
  }
  if ((norm === "markdown") || (norm === "md")) {
    return "markdown";
  }
  if (norm === "csv") {
    return "csv";
  }
  throw new Error(`Unsupported --format "${raw}". Expected one of: json, box, markdown, csv.`);
};

/** Parses the --large-numbers flag (none, footer, all), defaulting to footer. */
export const parseLargeNumberMode = (raw?: string | undefined): LargeNumberMode => {
  if ((raw === undefined) || (raw === "")) {
    return "footer";
  }
  const norm = (raw.trim()).toLowerCase();
  if (norm === "none") {
    return "none";
  }
  if (norm === "footer") {
    return "footer";
  }
  if (norm === "all") {
    return "all";
  }
  throw new Error(`Unsupported --large-numbers "${raw}". Expected one of: none, footer, all.`);
};

/** Normalizes any Lion result value into a DuckBoxTableInput, wrapping scalars in a single-cell value table. */
export const valueToTableInput = (value: unknown, title?: string | undefined): DuckBoxTableInput => {
  const norm = normalizeToDuckBoxTable(value);
  if (norm !== undefined) {
    return title === undefined ? norm : { "columns": norm.columns, "rows": norm.rows, title };
  }
  const colType = inferScalarTypeName(value);
  const isNum = (colType === "integer") || (colType === "number");
  return { "columns": [{ "align": (isNum ? "right" : "left"), "name": "value", "type": colType }], "rows": [[value]], title };
};

/** Renders an explicit DuckBoxTableInput respecting the non-TTY pipe safety gate and terminal options. */
export const renderCliTable = (table: DuckBoxTableInput, options?: CliDuckBoxOptions | undefined): DuckBoxRenderResult => {
  const opts = options ?? {  };
  const isTty = opts.isTty ?? (process.stdout.isTTY === true);
  const noColor = opts.noColor ?? (process.env.NO_COLOR !== undefined);
  const explicit = parseCliFormat(opts.explicitFormat);
  const format = resolveOutputFormat((explicit ?? ""), isTty, (opts.ttyOptIn === true));
  const color = resolveColorEnabled(isTty, noColor, (opts.colorOptIn !== false));
  const termCols = process.stdout.columns ?? 100;
  const rawMaxW = opts.maxWidth ?? 0;
  const resolvedWidth = rawMaxW > 0 ? rawMaxW : termCols;
  const renderOpts = { "ascii": opts.ascii, color, format, "largeNumberMode": (opts.largeNumberMode ?? "footer"), "maxCols": opts.maxCols, "maxColWidth": opts.maxColWidth, "maxRows": opts.maxRows, "maxWidth": resolvedWidth, "showTypes": opts.showTypes };
  return renderDuckBoxTable(table, (renderOpts as DuckBoxRenderOptions));
};

/** Formats a Lion CLI evaluation result: preserves exact writeJson output unconditionally on non-TTY pipes unless an explicit non-json --format is requested. */
export const formatCliOutput = (value: unknown, options?: CliDuckBoxOptions | undefined): Effect.Effect<string, unknown> => {
  const opts = options ?? {  };
  const isTty = opts.isTty ?? (process.stdout.isTTY === true);
  const explicit = parseCliFormat(opts.explicitFormat);
  const format = resolveOutputFormat((explicit ?? ""), isTty, (opts.ttyOptIn === true));
  if (format === "json") {
    return writeJson(value, 2);
  }
  const table = valueToTableInput(value, opts.title);
  const res = renderCliTable(table, options);
  return Effect.succeed(res.rendered);
};

/** Formats a pre-built DuckBoxTableInput (such as lion summarize output) while returning raw writeJson(rawValue, 2) unconditionally when format resolves to json. */
export const formatCliTableOutput = (table: DuckBoxTableInput, rawValue: unknown, options?: CliDuckBoxOptions | undefined): Effect.Effect<string, unknown> => {
  const opts = options ?? {  };
  const isTty = opts.isTty ?? (process.stdout.isTTY === true);
  const explicit = parseCliFormat(opts.explicitFormat);
  const format = resolveOutputFormat((explicit ?? ""), isTty, (opts.ttyOptIn === true));
  if (format === "json") {
    return writeJson(rawValue, 2);
  }
  const res = renderCliTable(table, options);
  return Effect.succeed(res.rendered);
};
