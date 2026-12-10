/**
 * Modular policy extension ensuring every turbo.json task that caches generated docs/ or docs/artifacts/ outputs declares all required inputs (docs-model, history/releases, examples, policy/invariants, policy/spec-targets.json, research, specs) and artifact outputs (playground.html, research.html, view.html, capability-atlas.json).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec } from "./types.ts";

export interface TurboTaskConfigShape {
  readonly cache?: boolean;
  readonly inputs?: readonly string[];
  readonly outputs?: readonly string[];
}

export interface TurboDocsCacheRecord {
  readonly cacheEnabled: boolean;
  readonly cachesArtifactsOutput: boolean;
  readonly cachesDocsOutput: boolean;
  readonly hasCapabilityAtlasJsonOutput: boolean;
  readonly hasDocsModelInput: boolean;
  readonly hasExamplesInput: boolean;
  readonly hasHistoryReleasesInput: boolean;
  readonly hasInvariantsInput: boolean;
  readonly hasPlaygroundOutput: boolean;
  readonly hasResearchInput: boolean;
  readonly hasResearchOutput: boolean;
  readonly hasSpecsInput: boolean;
  readonly hasSpecTargetsInput: boolean;
  readonly hasViewOutput: boolean;
  readonly task: string;
}

interface TurboConfigShape {
  readonly tasks?: Readonly<Record<string, TurboTaskConfigShape>>;
}

export const auditTurboDocsTask = (
  task: string,
  config: TurboTaskConfigShape
): TurboDocsCacheRecord => {
  const outputs = config.outputs ?? [];
  const inputs = config.inputs ?? [];
  const cachesDocsOutput = outputs.some(
    (out) =>
      out.includes("/docs/docs.html") ||
      out.includes("/docs/llms-full.txt") ||
      out.includes("/docs/index.html")
  );
  const cachesArtifactsOutput = outputs.some((out) =>
    out.includes("/docs/artifacts")
  );
  const cacheEnabled = config.cache !== false;
  const hasDocsModelInput = inputs.some((inp) => inp.includes("docs-model"));
  const hasHistoryReleasesInput = inputs.some((inp) =>
    inp.includes("history/releases")
  );
  const hasExamplesInput = inputs.some((inp) =>
    inp.includes("packages/examples")
  );
  const hasInvariantsInput = inputs.some((inp) =>
    inp.includes("policy/invariants")
  );
  const hasResearchInput = inputs.some((inp) => inp.includes("research"));
  const hasSpecsInput = inputs.some((inp) => inp.includes("specs"));
  const hasSpecTargetsInput = inputs.some((inp) =>
    inp.includes("policy/spec-targets.json")
  );
  const hasPlaygroundOutput = outputs.some((out) =>
    out.includes("/docs/playground.html")
  );
  const hasResearchOutput = outputs.some((out) =>
    out.includes("/docs/research.html")
  );
  const hasViewOutput = outputs.some((out) => out.includes("/docs/view.html"));
  const hasCapabilityAtlasJsonOutput = outputs.some((out) =>
    out.includes("/packages/examples/capability-atlas.json")
  );
  return {
    cacheEnabled,
    cachesArtifactsOutput,
    cachesDocsOutput,
    hasCapabilityAtlasJsonOutput,
    hasDocsModelInput,
    hasExamplesInput,
    hasHistoryReleasesInput,
    hasInvariantsInput,
    hasPlaygroundOutput,
    hasResearchInput,
    hasResearchOutput,
    hasSpecTargetsInput,
    hasSpecsInput,
    hasViewOutput,
    task,
  };
};

export const collectTurboDocsCacheAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const turboPath = join(repoRoot, "turbo.json");
  if (!existsSync(turboPath)) {
    return [];
  }
  let parsed = undefined as TurboConfigShape | undefined;
  try {
    parsed = JSON.parse(readFileSync(turboPath, "utf8")) as TurboConfigShape;
  } catch (err) {
    return [];
  }
  if (!(parsed && parsed.tasks)) {
    return [];
  }
  const tasks = parsed.tasks;
  const atoms = [] as unknown[];
  const taskNames = Object.keys(tasks).sort();
  for (const taskName of taskNames) {
    const cfg = tasks[taskName];
    if (!cfg) {
      continue;
    }
    const rec = auditTurboDocsTask(taskName, cfg);
    atoms.push([
      "turbo_docs_cache_task",
      ["quote", rec.task],
      rec.cachesDocsOutput,
      rec.cacheEnabled,
      rec.hasDocsModelInput,
      rec.hasHistoryReleasesInput,
    ]);
    if (rec.cachesArtifactsOutput) {
      atoms.push([
        "turbo_artifact_cache_task",
        ["quote", rec.task],
        rec.cachesArtifactsOutput,
        rec.cacheEnabled,
        rec.hasExamplesInput,
        rec.hasInvariantsInput,
        rec.hasResearchInput,
        rec.hasSpecsInput,
      ]);
      atoms.push([
        "turbo_artifact_cache_io",
        ["quote", rec.task],
        rec.cachesArtifactsOutput,
        rec.cacheEnabled,
        rec.hasSpecTargetsInput,
        rec.hasPlaygroundOutput,
        rec.hasResearchOutput,
        rec.hasViewOutput,
        rec.hasCapabilityAtlasJsonOutput,
      ]);
    }
  }
  return atoms;
};

export const turboDocsCacheExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectTurboDocsCacheAtoms(repoRoot),
  name: "turbo-docs-cache",
};
