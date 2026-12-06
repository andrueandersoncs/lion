// Generated from specs/metrics/repo-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared repository policy, history, and fact-quoting helpers extracted from duplicated TypeScript utilities across @lionlang/metrics and @lionlang/history.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** True when a repository-relative path reference is non-empty, not absolute, and contains no parent-directory traversal segment. */
export const isSafeRelativePath = (ref: string): boolean => {
  return (ref.length > 0) && !(ref.startsWith("/")) && !((ref.split("/")).includes(".."));
};

/** Checks whether a friction-ledger gate reference resolves to a known policy violation kind, a known probe ID, or an existing repository-relative file. */
export const isFrictionGateVerified = (ref: string, repoRoot: string, policyKinds: ReadonlySet<string>, probeIds: ReadonlySet<string>): boolean => {
  if (ref.startsWith("policy:")) {
    return policyKinds.has(ref.slice(7));
  }
  if (ref.startsWith("probe:")) {
    return probeIds.has(ref.slice(6));
  }
  return isSafeRelativePath(ref) && existsSync(join(repoRoot, ref));
};

/** Wraps tabular rows into a Lion `["fact", [relation, ["quote", arg], ...], ...]` form, returning an empty list when `rows` is empty. */
export const quoteFactRows = (relation: string, rows: readonly (readonly unknown[])[]): unknown[][] => {
  if (rows.length === 0) {
    return [];
  }
  return [["fact", ...(rows.map(((row) => [relation, ...(row.map(((val) => ["quote", val])))])))]];
};

/** Filters out empty or reserved top-level tokens when extracting CLI subcommand names from source. */
export const isCliSubcommandName = (name: string): boolean => {
  return (name !== "") && (name !== "lion") && (name !== "export") && (name !== "import");
};

/** Reads a UTF-8 text file if it exists on disk, returning an empty string otherwise. */
export const readTextOrEmpty = (absPath: string): string =>
  existsSync(absPath) ? readFileSync(absPath, "utf8") : "";
