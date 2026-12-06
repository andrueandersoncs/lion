// Generated from specs/metrics/policy-component-boundaries.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy collector enforcing component-level public file_exposed boundaries and shrink-only intra-package component cycle baselines from .lion/model.json while keeping gravity-well and CNM split-cluster cohesion diagnostics strictly advisory.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { analyzeComponentCohesion, extractCycleBaselineFromModel, extractExposedFilesFromModel } from "../component-cohesion.ts";
import { analyzeTypeScriptCorpus } from "../quality-analysis.ts";
import { listNonTestPackageTs } from "../quality-inventory.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Collects component_surface_violation, component_new_cycle, and component_stale_cycle_baseline Lion fact atoms from .lion/model.json and the non-test workspace runtime import graph. */
export const collectComponentBoundariesAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  const modelPath = join(root, ".lion", "model.json");
  if (!(existsSync(modelPath))) {
    return atoms;
  }
  let modelJson: unknown = undefined;
  try {
    modelJson = JSON.parse(readFileSync(modelPath, "utf8"));
  } catch (_err) {
    return atoms;
  }
  const exposedByComp = extractExposedFilesFromModel(modelJson);
  const cycleBaseline = extractCycleBaselineFromModel(modelJson);
  const nonTestTs = listNonTestPackageTs(root);
  if (nonTestTs.length === 0) {
    return atoms;
  }
  const tsAnalysis = analyzeTypeScriptCorpus(root, nonTestTs);
  const cohesion = analyzeComponentCohesion(nonTestTs, tsAnalysis.importEdges, exposedByComp, cycleBaseline);
  for (const v of cohesion.surfaceViolations) {
    atoms.push(["component_surface_violation", ["quote", v.srcFile], ["quote", v.tgtFile], ["quote", v.tgtComp]]);
  }
  const sccByComp = new Map<string, string>();
  for (const scc of cohesion.componentCycles) {
    {
      const joined = scc.join(" <-> ");
      for (const c of scc) {
        sccByComp.set(c, joined);
      }
    }
  }
  for (const comp of cohesion.unbaselinedCycleComponents) {
    atoms.push(["component_new_cycle", ["quote", comp], ["quote", (sccByComp.get(comp) ?? comp)]]);
  }
  for (const comp of cohesion.staleCycleBaselineComponents) {
    atoms.push(["component_stale_cycle_baseline", ["quote", comp]]);
  }
  return atoms;
};

const formatComponentBoundariesHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "component-surface-violation") {
    return `import only declared file_exposed entry points (${violation.detail}), or declare an intentional facade in .lion/model.json`;
  }
  if (violation.kind === "component-new-cycle") {
    return `break the new intra-package component cycle involving ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "component-stale-cycle-baseline") {
    return `remove stale comp_cycle_baseline entry ${violation.subject} from .lion/model.json because it is no longer in an intra-package component cycle`;
  }
  return undefined;
};

export const componentBoundariesExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectComponentBoundariesAtoms(repoRoot)), "formatHint": formatComponentBoundariesHint, "name": "component-boundaries" };
