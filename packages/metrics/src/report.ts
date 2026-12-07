// Generated from specs/metrics/report.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI argument parser and tabular report formatters for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { classifyLongOptionToken, extractInlineOptionValue, extractOptionName, isKnownFlagName } from "./cli-args-kernel.ts";

export interface Arguments {
  /** True when `--name` is given. */
  readonly flag: (name: string) => boolean;
  /** All `--name` flags given (excluding known options), sorted uniquely. */
  readonly flags: readonly string[];
  /** The last word after `--name` (or inline `--name=value`), when it is given. */
  readonly option: (name: string) => string | undefined;
  /** All values given for `--name` in order (supports repeated `--name a --name b` and `--name=a`). */
  readonly optionAll: (name: string) => readonly string[];
  /** The words that are neither a flag nor an option's value. */
  readonly rest: readonly string[];
  /** Returns sorted unique parsed `--flag` names not listed in `knownFlags`. */
  readonly unknownFlags: (knownFlags: readonly string[]) => readonly string[];
}

export interface MetricsCliSpec {
  readonly knownFlags: readonly string[];
  readonly name: string;
  readonly options?: readonly string[] | undefined;
}

export const count = (value: number | undefined): string =>
  value === undefined ? "n/a" : value.toLocaleString("en-US");

export const change = (before: number | undefined, after: number | undefined): string => {
  if ((before === undefined) || (after === undefined)) {
    return "";
  }
  const difference = after - before;
  if (difference === 0) {
    return "0";
  }
  const sign = difference > 0 ? "+" : "−";
  const amount = `${sign}${count(Math.abs(difference))}`;
  if (before === 0) {
    return amount;
  }
  const percent = (((Math.abs(difference) / before) * 100)).toFixed(1);
  return `${amount} (${sign}${percent}%)`;
};

export const table = (rows: readonly (readonly string[])[]): string => {
  const widths: number[] = [];
  for (const row of rows) {
    for (const [column, cell] of row.entries()) {
      widths[column] = Math.max((widths[column] ?? 0), cell.length);
    }
  }
  return (rows.map(((row) => ((row.map(((cell, column) => column === 0 ? cell.padEnd((widths[column] ?? 0)) : cell.padStart((widths[column] ?? 0))))).join("  ")).trimEnd()))).join("\n");
};

export const readArguments = (words: readonly string[], options: readonly string[]): Arguments => {
  const rest: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const allValues = new Map<string, string[]>();
  let afterTerminator = false;
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? "";
    if (afterTerminator) {
      {
        rest.push(word);
        continue;
      }
    }
    const kind = classifyLongOptionToken(word, options);
    if (kind === "terminator") {
      {
        afterTerminator = true;
        continue;
      }
    }
    if (kind === "positional") {
      {
        rest.push(word);
        continue;
      }
    }
    if (kind === "option-inline") {
      {
        const key = extractOptionName(word);
        const val = extractInlineOptionValue(word);
        values.set(key, val);
        const list = allValues.get(key) ?? ([] as string[]);
        list.push(val);
        allValues.set(key, list);
        continue;
      }
    }
    if (kind === "option-next") {
      {
        const key = extractOptionName(word);
        const val = words[(at + 1)] ?? "";
        values.set(key, val);
        const list = allValues.get(key) ?? ([] as string[]);
        list.push(val);
        allValues.set(key, list);
        at += 1;
        continue;
      }
    }
    flags.add(word.slice(2));
  }
  const sortedFlags = ([...(flags)]).sort();
  return { "flag": ((name) => flags.has(name)), "flags": sortedFlags, "option": ((name) => values.get(name)), "optionAll": ((name) => allValues.get(name) ?? ([] as readonly string[])), rest, "unknownFlags": ((knownFlags) => sortedFlags.filter(((name) => !(isKnownFlagName(name, knownFlags))))) };
};

/** Fails fast with an actionable error message if any parsed CLI flag is not listed in knownFlags. */
export const assertKnownFlags = (cliName: string, args: Arguments, knownFlags: readonly string[]): void => {
  const unknown = args.unknownFlags(knownFlags);
  if (unknown.length > 0) {
    {
      const formatted = (unknown.map(((flag) => `--${flag}`))).join(", ");
      throw new Error(`Unknown flag(s) for ${cliName}: ${formatted}`);
    }
  }
};

/** Filters named items by CLI substring words (returning all items when words is empty). */
export const selectByNameWords = <T extends { readonly name: string }>(items: readonly T[], words: readonly string[]): readonly T[] =>
  words.length === 0 ? items : items.filter(((item) => words.some(((word) => item.name.includes(word)))));

export const parseOptionalNum = (raw: string | undefined): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};

/** Parses CLI words via readArguments and validates unknown flags via assertKnownFlags in one canonical helper. */
export const runMetricsCli = (spec: MetricsCliSpec, argv: readonly string[]): Arguments => {
  const args = readArguments(argv, (spec.options ?? ([] as readonly string[])));
  assertKnownFlags(spec.name, args, spec.knownFlags);
  return args;
};
