// Generated from specs/metrics/policy-turbo-docs-cache.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every turbo.json task that caches generated docs/ or docs/artifacts/ outputs declares all required docs-model, history/releases, examples, policy/invariants, research, and specs inputs.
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
  readonly cachesArtifactsOutput: boolean;
  readonly cachesDocsOutput: boolean;
  readonly hasDocsModelInput: boolean;
  readonly hasExamplesInput: boolean;
  readonly hasHistoryReleasesInput: boolean;
  readonly hasInvariantsInput: boolean;
  readonly hasResearchInput: boolean;
  readonly hasSpecsInput: boolean;
  readonly task: string;
}

interface TurboConfigShape {
  readonly tasks?: Readonly<Record<string, TurboTaskConfigShape>>;
}

export const auditTurboDocsTask = (task: string, config: TurboTaskConfigShape): TurboDocsCacheRecord => {
  const outputs = config.outputs ?? [];
  const inputs = config.inputs ?? [];
  const cachesDocsOutput = outputs.some(((out) => out.includes("/docs/docs.html") || out.includes("/docs/llms-full.txt") || out.includes("/docs/index.html")));
  const cachesArtifactsOutput = outputs.some(((out) => out.includes("/docs/artifacts")));
  const cacheEnabled = config.cache !== false;
  const hasDocsModelInput = inputs.some(((inp) => inp.includes("docs-model")));
  const hasHistoryReleasesInput = inputs.some(((inp) => inp.includes("history/releases")));
  const hasExamplesInput = inputs.some(((inp) => inp.includes("packages/examples")));
  const hasInvariantsInput = inputs.some(((inp) => inp.includes("policy/invariants")));
  const hasResearchInput = inputs.some(((inp) => inp.includes("research")));
  const hasSpecsInput = inputs.some(((inp) => inp.includes("specs")));
  return { cacheEnabled, cachesArtifactsOutput, cachesDocsOutput, hasDocsModelInput, hasExamplesInput, hasHistoryReleasesInput, hasInvariantsInput, hasResearchInput, hasSpecsInput, task };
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
      if (rec.cachesArtifactsOutput) {
        atoms.push(["turbo_artifact_cache_task", ["quote", rec.task], rec.cachesArtifactsOutput, rec.cacheEnabled, rec.hasExamplesInput, rec.hasInvariantsInput, rec.hasResearchInput, rec.hasSpecsInput]);
      }
    }
  }
  return atoms;
};

export const formatTurboDocsCacheHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "turbo-docs-cache-missing-input") {
    return `add \`../../docs-model/**\` and \`../../history/releases/**\` to \`${violation.subject}\` inputs in \`turbo.json\` (or set \`"cache": false\`) so cached builds never restore stale docs`;
  }
  if (violation.kind === "turbo-artifact-cache-missing-input") {
    return `add \`../../packages/examples/**\`, \`../../policy/invariants/**\`, \`../../research/**\`, and \`../../specs/**\` to \`${violation.subject}\` inputs in \`turbo.json\` (or set \`"cache": false\`) so shared worktree caches never replay stale docs/artifacts/`;
  }
  return undefined;
};

export const turboDocsCacheExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectTurboDocsCacheAtoms(repoRoot)), "formatHint": formatTurboDocsCacheHint, "name": "turbo-docs-cache" };
