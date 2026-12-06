// Generated from specs/metrics/policy-spec-unused-symbols.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension flagging unused value/type/default imports, non-exported constants, non-exported helper functions, non-exported classes, and private: types/interfaces across all specs/**\/*.lion.json via the shared Lion-verified spec-unused-symbols analyzer.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findUnusedSpecSymbols, formatUnusedSpecSymbolDiagnostic } from "../spec-unused-symbols.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface SpecUnusedSymbolRecord {
  readonly detail: string;
  readonly specRef: string;
}

const walkSpecFiles = (dir: string, relPrefix: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  const entries = readdirSync(dir, { "withFileTypes": true });
  for (const entry of entries) {
    {
      const rel = relPrefix === "" ? entry.name : `${relPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walkSpecFiles(join(dir, entry.name), rel, out);
      }
      if (entry.isFile() && entry.name.endsWith(".lion.json")) {
        (out).push(rel);
      }
    }
  }
};

/** Walks all specs/**\/*.lion.json under repoRoot and returns records for every unused import, unused non-exported constant, unused non-exported helper function, unused non-exported class, or unused private: interface/type found. */
export const collectSpecUnusedSymbols = (repoRoot: string): readonly SpecUnusedSymbolRecord[] => {
  const specsDir = join(repoRoot, "specs");
  const files = [] as string[];
  walkSpecFiles(specsDir, "", files);
  files.sort();
  const records = [] as SpecUnusedSymbolRecord[];
  for (const rel of files) {
    {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(join(specsDir, rel), "utf8"));
      } catch (_err) {
        continue;
      }
      const hits = findUnusedSpecSymbols(parsed);
      for (const hit of hits) {
        (records).push({ "detail": formatUnusedSpecSymbolDiagnostic(hit), "specRef": `specs/${rel}` });
      }
    }
  }
  return records;
};

export const specUnusedSymbolsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectSpecUnusedSymbols(repoRoot)).map(((rec) => ["spec_unused_symbol", ["quote", rec.specRef], ["quote", rec.detail]]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "spec-unused-symbol" ? `prune or use the unused symbol in ${violation.subject} (${violation.detail}) and re-run \`bun run extract --changed\`` : undefined), "name": "spec-unused-symbols" };
