// Generated from specs/metrics/policy-spec-unused-symbols.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension flagging unused value/type/default imports, non-exported constants, non-exported helper functions, non-exported classes, and private: types/interfaces across all specs/**\/*.lion.json via the shared Lion-verified spec-unused-symbols analyzer.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { findUnusedSpecSymbols, formatUnusedSpecSymbolDiagnostic } from "../spec-unused-symbols.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface SpecUnusedSymbolRecord {
  readonly detail: string;
  readonly specRef: string;
}

/** Walks all specs/**\/*.lion.json under repoRoot via listSpecFilesRecursive and returns records for every unused import, unused non-exported constant, unused non-exported helper function, unused non-exported class, or unused private: interface/type found. */
export const collectSpecUnusedSymbols = (repoRoot: string): readonly SpecUnusedSymbolRecord[] => {
  const files = listSpecFilesRecursive(repoRoot);
  const records = [] as SpecUnusedSymbolRecord[];
  for (const absPath of files) {
    {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(absPath, "utf8"));
      } catch (_err) {
        continue;
      }
      const specRef = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const hits = findUnusedSpecSymbols(parsed);
      for (const hit of hits) {
        (records).push({ "detail": formatUnusedSpecSymbolDiagnostic(hit), specRef });
      }
    }
  }
  return records;
};

export const specUnusedSymbolsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectSpecUnusedSymbols(repoRoot)).map(((rec) => ["spec_unused_symbol", ["quote", rec.specRef], ["quote", rec.detail]]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "spec-unused-symbol" ? `prune or use the unused symbol in ${violation.subject} (${violation.detail}) and re-run \`bun run extract --changed\`` : undefined), "name": "spec-unused-symbols" };
