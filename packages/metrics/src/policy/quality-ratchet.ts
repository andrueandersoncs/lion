// Generated from specs/metrics/policy-quality-ratchet.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular repository policy ratchet locking in zero missing spec module names, zero message topic splits, post-deduplication cross-spec and handwritten-TS AST clone ceilings, and circular runtime import SCC file ceiling.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { analyzeConceptualCorpus, analyzeSpecCorpus, analyzeTypeScriptCorpus, walkRepoFiles } from "../quality-analysis.ts";
import { listNonTestPackageTs } from "../quality-inventory.ts";
import { auditRepoInvariantFloor, auditRepoShrinkOnlyBaseline } from "../ratchet-baseline-engine.ts";
import type { PolicyExtensionSpec } from "./types.ts";

export const CROSS_SPEC_CLONE_CEILING: number = 0;

export const HANDWRITTEN_TS_CLONE_CEILING: number = 0;

export const CYCLIC_IMPORT_FILE_CEILING: number = 0;

export const DUPLICATE_SPEC_EXPORT_CEILING: number = 11;

export const MESSAGE_READINGS_CEILING: number = 252;

export const UNEXTRACTED_SURFACE_BPS_CEILING: number = 1200;

/** Counts files belonging to strongly-connected components of size >= 2 (or self-loops) in the runtime import graph via Tarjan SCC. */
export const countCyclicImportFiles = (files: readonly string[], edges: readonly (readonly [string, string])[]): number => {
  const nodeSet = new Set<string>(files);
  const adj = new Map<string, Set<string>>();
  const selfLoops = new Set<string>();
  for (const edge of edges) {
    const u = edge[0];
    const v = edge[1];
    if (!(nodeSet.has(u)) || !(nodeSet.has(v))) {
      continue;
    }
    if (u === v) {
      selfLoops.add(u);
    }
    const bucket = adj.get(u) ?? new Set<string>();
    bucket.add(v);
    adj.set(u, bucket);
  }
  let nextIdx: number = 0;
  const indexMap = new Map<string, number>();
  const lowMap = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  let cyclicCount: number = 0;
  const dfs = (v: string) => {
  indexMap.set(v, nextIdx);
  lowMap.set(v, nextIdx);
  nextIdx += 1;
  stack.push(v);
  onStack.add(v);
  const neighbors = adj.get(v);
  if (neighbors !== undefined) {
    for (const w of neighbors) {
      if (!(indexMap.has(w))) {
        dfs(w);
        const lv = lowMap.get(v) ?? 0;
        const lw = lowMap.get(w) ?? 0;
        if (lw < lv) {
          lowMap.set(v, lw);
        }
      } else if (onStack.has(w)) {
        const lv = lowMap.get(v) ?? 0;
        const iw = indexMap.get(w) ?? 0;
        if (iw < lv) {
          lowMap.set(v, iw);
        }
      }
    }
  }
  if (lowMap.get(v) === indexMap.get(v)) {
    const comp: string[] = [];
    while (stack.length > 0) {
      const w = stack.pop();
      if (w === undefined) {
        break;
      }
      onStack.delete(w);
      comp.push(w);
      if (w === v) {
        break;
      }
    }
    if ((comp.length > 1) || ((comp.length === 1) && selfLoops.has(v))) {
      cyclicCount += comp.length;
    }
  }
};
  for (const f of files) {
    if (!(indexMap.has(f))) {
      dfs(f);
    }
  }
  return cyclicCount;
};

/** Collects spec-conformance, message-topic-split, AST clone ceiling, and circular-import SCC facts for the modular quality-ratchet policy invariant. */
export const collectQualityRatchetAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms: unknown[] = [];
  const specFiles = (walkRepoFiles(repoRoot, "specs")).filter(((p) => p.endsWith(".lion.json")));
  const nonTestTs = listNonTestPackageTs(repoRoot);
  const tsAnalysis = analyzeTypeScriptCorpus(repoRoot, nonTestTs);
  const specAnalysis = analyzeSpecCorpus(repoRoot, specFiles, tsAnalysis.importedSymbolsByTarget);
  const cyclicFiles = countCyclicImportFiles(nonTestTs, tsAnalysis.importEdges);
  atoms.push(["quality_spec_conformance", specAnalysis.totalSpecs, specAnalysis.conformingSpecs]);
  atoms.push(["quality_cross_spec_clone_count", specAnalysis.cloneGroups.length, CROSS_SPEC_CLONE_CEILING]);
  atoms.push(["quality_handwritten_ts_clone_count", tsAnalysis.cloneGroups.length, HANDWRITTEN_TS_CLONE_CEILING]);
  atoms.push(["quality_cyclic_import_count", cyclicFiles, CYCLIC_IMPORT_FILE_CEILING]);
  atoms.push(["quality_duplicate_spec_export_count", specAnalysis.duplicateExports.length, DUPLICATE_SPEC_EXPORT_CEILING]);
  const unextractedBps = tsAnalysis.nonTestFiles > 0 ? Math.round(((tsAnalysis.handwrittenFiles * 10_000) / tsAnalysis.nonTestFiles)) : 0;
  atoms.push(["quality_unextracted_surface_bps", unextractedBps, UNEXTRACTED_SURFACE_BPS_CEILING]);
  if (existsSync(join(repoRoot, "packages/metrics/src/message-rules.json"))) {
    const conceptual = analyzeConceptualCorpus(repoRoot, [], {  }, specFiles);
    atoms.push(["quality_message_readings_count", conceptual.messageReadingsTotal, MESSAGE_READINGS_CEILING]);
    for (const split of conceptual.topicSplits) {
      atoms.push(["quality_message_topic_split", ["quote", split.canonical], ["quote", split.topics.join(" / ")]]);
    }
  }
  const shrinkOnlyBaseline = auditRepoShrinkOnlyBaseline(repoRoot);
  if (shrinkOnlyBaseline !== undefined) {
    for (const s of shrinkOnlyBaseline.scopes) {
      atoms.push(["shrink_only_baseline_verified", ["quote", s.scope], s.entryCount, s.effectiveKeys.length]);
    }
    for (const v of shrinkOnlyBaseline.violations) {
      atoms.push(["shrink_only_baseline_violation", ["quote", v.scope], ["quote", v.kind], ["quote", v.detail]]);
    }
  }
  const invariantFloor = auditRepoInvariantFloor(repoRoot);
  if (invariantFloor !== undefined) {
    atoms.push(["invariant_floor_verified", invariantFloor.ceilingCount, invariantFloor.policyRuleCount, invariantFloor.snapshotCount]);
    for (const v of invariantFloor.violations) {
      atoms.push(["invariant_floor_violation", ["quote", v.id], ["quote", v.kind], ["quote", v.detail]]);
    }
  }
  return atoms;
};

export const qualityRatchetExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectQualityRatchetAtoms(repoRoot)), "name": "quality-ratchet" };
