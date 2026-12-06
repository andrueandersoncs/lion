// Generated from specs/metrics/policy-mutated-source-parse-errors.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing zero TypeScript parse errors across MUTATIONS via findMutatedSourceParseErrors.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] extra_mutated_parse_diagnostic_count_exact (proved: true, proof/valid?: true)
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { findMutatedSourceParseErrors, type Mutation } from "../mutation.ts";
import { MUTATIONS } from "../mutations.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Returns the number of additional TypeScript parse diagnostics beyond the primary first diagnostic. */
export const extraMutatedParseDiagnosticCount = (diagnosticCount: number): number =>
  diagnosticCount > 1 ? (diagnosticCount - 1) : 0;

/** Formats a concise single-line summary of the parse diagnostics returned for a mutated source file. */
export const formatMutatedParseDiagnosticSummary = (diagnostics: readonly string[]): string => {
  const first = diagnostics[0] ?? "TypeScript parse diagnostic";
  const extra = extraMutatedParseDiagnosticCount(diagnostics.length);
  return extra > 0 ? `${first} (+${extra} more)` : first;
};

/** Collects deterministically sorted mutated_source_parse_error Datalog fact atoms for an explicit mutation list. */
export const collectMutatedSourceParseErrorAtomsFor = (mutations: readonly Mutation[], repoRoot: string, targetFiles?: ReadonlySet<string>, readText?: (file: string) => string | undefined): readonly unknown[] => {
  const errors = findMutatedSourceParseErrors(mutations, repoRoot, targetFiles, readText);
  const sorted = (errors.slice()).sort(((a, b) => a.file !== b.file ? a.file.localeCompare(b.file) : a.name.localeCompare(b.name)));
  const atoms = [] as unknown[];
  for (const err of sorted) {
    {
      const diagnostic = formatMutatedParseDiagnosticSummary(err.diagnostics);
      atoms.push(["mutated_source_parse_error", ["quote", err.file], ["quote", err.name], ["quote", diagnostic]]);
    }
  }
  return atoms;
};

/** Collects mutated_source_parse_error Datalog fact atoms across MUTATIONS when packages/metrics/src/mutations.ts exists in repoRoot. */
export const collectMutatedSourceParseErrorAtoms = (repoRoot: string): readonly unknown[] => {
  if (!(existsSync(join(repoRoot, "packages/metrics/src/mutations.ts")))) {
    return [];
  }
  return collectMutatedSourceParseErrorAtomsFor(MUTATIONS, repoRoot);
};

export const formatMutatedSourceParseErrorHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "mutated-source-parse-error" ? `fix the mutation replacement in packages/metrics/src/mutations.ts (via specs/metrics/mutations.lion.json) for ${violation.subject} so the mutated source parses cleanly (${violation.detail})` : undefined;

export const mutatedSourceParseErrorsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectMutatedSourceParseErrorAtoms(repoRoot)), "formatHint": formatMutatedSourceParseErrorHint, "name": "mutated-source-parse-errors" };
