// Generated from specs/metrics/policy-spec-unresolved-constants.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension flagging unresolved SCREAMING_SNAKE_CASE constants, camelCase/PascalCase identifiers, and same-block forward-referenced local variables across all specs/**\/*.lion.json via the shared Lion-verified spec-unresolved-constants analyzer.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { findUnresolvedSpecConstants, formatUnresolvedSpecConstantDiagnostic } from "../spec-unresolved-constants.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface SpecUnresolvedConstantRecord {
  readonly detail: string;
  readonly specRef: string;
}

export const specUnresolvedConstantsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectSpecUnresolvedConstants(repoRoot)).map(((rec) => ["spec_unresolved_constant", ["quote", rec.specRef], ["quote", rec.detail]]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "spec-unresolved-constant" ? `declare/import/fix or ["quote", ...] the unresolved identifier in ${violation.subject} (${violation.detail}) and re-run \`bun run extract --changed\`` : undefined), "name": "spec-unresolved-constants" };

/** Walks all specs/**\/*.lion.json under repoRoot via listSpecFilesRecursive and returns records for every unresolved SCREAMING_SNAKE_CASE constant identifier found. */
export const collectSpecUnresolvedConstants = (repoRoot: string): readonly SpecUnresolvedConstantRecord[] => {
  const files = listSpecFilesRecursive(repoRoot);
  const records = [] as SpecUnresolvedConstantRecord[];
  for (const absPath of files) {
    {
      let parsed: unknown = undefined;
      try {
        parsed = JSON.parse(readFileSync(absPath, "utf8"));
      } catch (_err) {
        continue;
      }
      const specRef = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const hits = findUnresolvedSpecConstants(parsed);
      for (const hit of hits) {
        records.push({ "detail": formatUnresolvedSpecConstantDiagnostic(hit), specRef });
      }
    }
  }
  return records;
};
