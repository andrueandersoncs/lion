// Generated from specs/metrics/policy-metrics-component-acyclicity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing strict intra-package layer stratification in @lionlang/metrics (metrics/(top) -> metrics/policy -> metrics/(root)) so metrics/(root) never statically imports metrics/policy and the metrics/(root) <-> metrics/policy component cycle can never recur.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { isDisallowedMetricsComponentEdge, METRICS_EXTERNAL_LAYER, METRICS_POLICY_LAYER, METRICS_ROOT_LAYER, METRICS_TOP_LAYER } from "../metrics-component-acyclicity-kernel.ts";
import { analyzeTypeScriptCorpus } from "../quality-analysis.ts";
import { listNonTestPackageTs } from "../quality-inventory.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface MetricsComponentEdgeViolation {
  readonly srcFile: string;
  readonly srcLayer: number;
  readonly tgtFile: string;
  readonly tgtLayer: number;
}

/** Maps a workspace-relative source file path to its @lionlang/metrics stratification layer (0 = metrics/(root), 1 = metrics/policy, 2 = metrics/(top), -1 = external). */
export const metricsComponentLayerOf = (relPath: string): number => {
  const norm = relPath.replaceAll("\\", "/");
  if (!(norm.startsWith("packages/metrics/"))) {
    return METRICS_EXTERNAL_LAYER;
  }
  if (norm.startsWith("packages/metrics/src/policy/")) {
    return METRICS_POLICY_LAYER;
  }
  if (norm.startsWith("packages/metrics/src/tests/")) {
    return METRICS_EXTERNAL_LAYER;
  }
  if (norm.startsWith("packages/metrics/src/")) {
    const rest = norm.slice(21);
    if (!(rest.includes("/"))) {
      return METRICS_ROOT_LAYER;
    }
    return METRICS_EXTERNAL_LAYER;
  }
  const topRest = norm.slice(17);
  if (!(topRest.includes("/"))) {
    return METRICS_TOP_LAYER;
  }
  return METRICS_EXTERNAL_LAYER;
};

/** Returns every disallowed upward intra-package runtime import edge between stratified @lionlang/metrics components in deterministic order. */
export const auditMetricsComponentAcyclicity = (files: readonly string[], importEdges: readonly (readonly [string, string])[]): readonly MetricsComponentEdgeViolation[] => {
  const fileSet = new Set<string>(files);
  const seen = new Set<string>();
  const out = [] as MetricsComponentEdgeViolation[];
  for (const edge of importEdges) {
    {
      const srcFile = edge[0];
      const tgtFile = edge[1];
      if (!(fileSet.has(srcFile)) || !(fileSet.has(tgtFile))) {
        continue;
      }
      const srcLayer = metricsComponentLayerOf(srcFile);
      const tgtLayer = metricsComponentLayerOf(tgtFile);
      if ((srcLayer >= 0) && (tgtLayer >= 0) && isDisallowedMetricsComponentEdge(srcLayer, tgtLayer)) {
        {
          const key = `${srcFile}->${tgtFile}`;
          if (!(seen.has(key))) {
            {
              seen.add(key);
              out.push({ srcFile, srcLayer, tgtFile, tgtLayer });
            }
          }
        }
      }
    }
  }
  return out.sort(((a, b) => a.srcFile !== b.srcFile ? a.srcFile.localeCompare(b.srcFile) : a.tgtFile.localeCompare(b.tgtFile)));
};

/** Collects metrics_upward_component_import Lion fact atoms from the workspace non-test TypeScript runtime import graph. */
export const collectMetricsComponentAcyclicityAtoms = (repoRoot: string): readonly unknown[] => {
  const nonTestTs = listNonTestPackageTs(repoRoot);
  if (nonTestTs.length === 0) {
    return [];
  }
  const tsAnalysis = analyzeTypeScriptCorpus(repoRoot, nonTestTs);
  const violations = auditMetricsComponentAcyclicity(nonTestTs, tsAnalysis.importEdges);
  const atoms = [] as unknown[];
  for (const v of violations) {
    {
      atoms.push(["metrics_upward_component_import", ["quote", v.srcFile], ["quote", v.tgtFile]]);
    }
  }
  return atoms;
};

export const formatMetricsComponentAcyclicityHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "metrics-root-imports-policy" ? `hoist shared helpers or extension-host abstractions out of packages/metrics/src/policy/ into packages/metrics/src/ so ${violation.subject} never imports metrics/policy (${violation.detail})` : undefined;

export const metricsComponentAcyclicityExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectMetricsComponentAcyclicityAtoms(repoRoot)), "formatHint": formatMetricsComponentAcyclicityHint, "name": "metrics-component-acyclicity" };
