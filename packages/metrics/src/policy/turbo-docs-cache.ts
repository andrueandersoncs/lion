// Generated from specs/metrics/policy-turbo-docs-cache.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every turbo.json task that caches generated docs/ outputs declares ../../docs-model/** and ../../history/releases/** in inputs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface TurboTaskConfigShape {
  readonly cache?: boolean;
  readonly inputs?: readonly string[];
  readonly outputs?: readonly string[];
}

export interface TurboDocsCacheRecord {
  readonly cacheEnabled: boolean;
  readonly cachesDocsOutput: boolean;
  readonly hasDocsModelInput: boolean;
  readonly hasHistoryReleasesInput: boolean;
  readonly task: string;
}

interface TurboConfigShape {
  readonly tasks?: Readonly<Record<string, TurboTaskConfigShape>>;
}

export const auditTurboDocsTask = (task: string, config: TurboTaskConfigShape): TurboDocsCacheRecord => {
  const outputs = config.outputs ?? [];
  const inputs = config.inputs ?? [];
  const cachesDocsOutput = outputs.some(((out) => out.includes("/docs/docs.html") || out.includes("/docs/llms-full.txt") || out.includes("/docs/index.html")));
  const cacheEnabled = config.cache !== false;
  const hasDocsModelInput = inputs.some(((inp) => inp.includes("docs-model")));
  const hasHistoryReleasesInput = inputs.some(((inp) => inp.includes("history/releases")));
  return { cacheEnabled, cachesDocsOutput, hasDocsModelInput, hasHistoryReleasesInput, task };
};

export const collectTurboDocsCacheAtoms = (repoRoot: string): readonly unknown[] => {
  const turboPath = join(repoRoot, "turbo.json");
  if (!(existsSync(turboPath))) {
    return [];
  }
  let parsed = undefined as TurboConfigShape | undefined;
  try {
    parsed = JSON.parse(readFileSync(turboPath, "utf8")) as TurboConfigShape;
  } catch (err) {
    {
      return [];
    }
  }
  if (!(parsed) || !(parsed.tasks)) {
    return [];
  }
  const tasks = parsed.tasks;
  const atoms = [] as unknown[];
  const taskNames = (Object.keys(tasks)).sort();
  for (const taskName of taskNames) {
    {
      const cfg = tasks[taskName];
      if (!(cfg)) {
        continue;
      }
      const rec = auditTurboDocsTask(taskName, cfg);
      atoms.push(["turbo_docs_cache_task", ["quote", rec.task], rec.cachesDocsOutput, rec.cacheEnabled, rec.hasDocsModelInput, rec.hasHistoryReleasesInput]);
    }
  }
  return atoms;
};

export const formatTurboDocsCacheHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "turbo-docs-cache-missing-input" ? `add \`../../docs-model/**\` and \`../../history/releases/**\` to \`${violation.subject}\` inputs in \`turbo.json\` (or set \`"cache": false\`) so cached builds never restore stale docs` : undefined;

export const turboDocsCacheExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectTurboDocsCacheAtoms(repoRoot)), "formatHint": formatTurboDocsCacheHint, "name": "turbo-docs-cache" };
