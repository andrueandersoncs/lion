/**
 * Unified 6-cell literal and conceptual redundancy, consistency, and cohesion measurement orchestrator and grounded entity-level Lion formal proof evaluator.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  createProofEnvelope,
  type SigningKeyPair,
} from "@lionlang/core/logic/envelope";
import { Effect } from "effect";
import { runGrid, summarize } from "./grid.ts";
import { evaluate, type Lion, load } from "./lion.ts";
import { messageRules } from "./message-rules.ts";
import {
  collectPolicyProgramFiles,
  collectRepoFacts,
  evaluateRepoPolicy,
  loadPolicyProgram,
} from "./policy.ts";
import {
  buildAttestationCertEntry,
  createAndVerifyAttestationBundle,
  type SignedAttestationBundle,
  type WrittenAttestationFiles,
  writeAndCheckAttestationBundle,
} from "./proof-envelope-attestation.ts";
import {
  analyzeConceptualCorpus,
  analyzeSpecCorpus,
  analyzeTypeScriptCorpus,
  type ConceptualCorpusAnalysis,
  type SpecCorpusAnalysis,
  type TypeScriptCorpusAnalysis,
  walkRepoFiles,
} from "./quality-analysis.ts";
import {
  type AuxiliaryAnalysis,
  analyzeAuxiliaryImplementations,
  listNonTestPackageTs,
  type RepoFileEntry,
  walkWholeRepoInventory,
} from "./quality-inventory.ts";
import {
  consistencyRatio,
  coverageCompletenessGap,
  partitionResidual,
  redundancyRatio,
  unifiedHealthScore,
} from "./quality-metrics-kernel.ts";
import { table } from "./report.ts";
import { CORE, inWorkingTree, REPOSITORY } from "./sources.ts";
import { messagesIn } from "./vocabulary.ts";

export interface ProofObligationResult {
  readonly name: string;
  readonly proved: boolean;
  readonly valid: boolean;
}

export interface ProofGroupResult {
  readonly holds: boolean;
  readonly obligations: readonly ProofObligationResult[];
}

export interface QualityCellResult {
  readonly axis: string;
  readonly count: number;
  readonly exact: string;
  readonly quality: string;
  readonly score: number;
}

export interface CoverageSummary {
  readonly analyzedPackages: number;
  readonly coveredTopDirs: number;
  readonly totalAnalyzedFiles: number;
  readonly totalImplFiles: number;
  readonly totalLangSymbols: number;
  readonly totalNonCodeFiles: number;
  readonly totalPackages: number;
  readonly totalRepoFiles: number;
  readonly totalSpecs: number;
  readonly totalTopDirs: number;
}

export interface GroundedCoverageInput {
  readonly accountedNonCode: readonly (readonly [string, string])[];
  readonly analyzedFiles: readonly (readonly [string, string])[];
  readonly analyzedLangSymbols: readonly (readonly [string, string])[];
  readonly files: readonly RepoFileEntry[];
  readonly langSymbols: readonly (readonly [string, string])[];
  readonly packages: readonly string[];
  readonly topDirs: readonly string[];
}

export interface QualityProofBundle {
  readonly cells: readonly QualityCellResult[];
  readonly coverage: CoverageSummary;
  readonly cyclicImportFiles: readonly string[];
  readonly illegallyExcludedImpls: readonly unknown[];
  readonly outOfBoundsMetrics: readonly unknown[];
  readonly partitionMismatches: readonly unknown[];
  readonly proofs: {
    readonly completeness: ProofGroupResult;
    readonly comprehensiveness: ProofGroupResult;
    readonly correctness: ProofGroupResult;
  };
  readonly unaccountedRepoFiles: readonly string[];
  readonly uncheckedImplFiles: readonly unknown[];
  readonly uncheckedLangSymbols: readonly unknown[];
  readonly uncheckedPackages: readonly string[];
  readonly uncheckedSpecs: readonly string[];
  readonly uncheckedTopDirs: readonly string[];
  readonly uncoveredCells: readonly unknown[];
  readonly uncoveredLayers: readonly unknown[];
  readonly unmappedExistingMetrics: readonly unknown[];
  readonly unmeasuredMetrics: readonly unknown[];
}

export interface QualityMetricEntry {
  readonly axis: "conceptual" | "literal";
  readonly id: string;
  readonly quality: "cohesion" | "consistency" | "redundancy";
  readonly value: number;
}

export interface QualityReport {
  readonly auxiliary: AuxiliaryAnalysis;
  readonly cells: readonly QualityCellResult[];
  readonly conceptual: ConceptualCorpusAnalysis;
  readonly cyclicImportFiles: readonly string[];
  readonly metrics: readonly QualityMetricEntry[];
  readonly proof: QualityProofBundle;
  readonly spec: SpecCorpusAnalysis;
  readonly ts: TypeScriptCorpusAnalysis;
  readonly unifiedHealth: number;
}

export interface QualityCliOptions {
  readonly attestDir?: string | undefined;
  readonly json: boolean;
  readonly proof: boolean;
  readonly top: number;
}

const MODEL_PATH = join(import.meta.dirname, "quality-model.json");

const PROOF_PATH = join(import.meta.dirname, "quality-proof.json");

const countValidJsonFiles = (
  repoRoot: string,
  relPaths: readonly string[]
): number => {
  let valid = 0;
  for (const rp of relPaths) {
    try {
      const parsed = JSON.parse(readFileSync(join(repoRoot, rp), "utf8"));
      if (parsed !== null && typeof parsed === "object") {
        valid += 1;
      }
    } catch (_err) {}
  }
  return valid;
};

const round4 = (x: number): number => Math.round(x * 10_000) / 10_000;

/** Evaluates the Lion Datalog quality model and all 23 grounded formal proof obligations (comprehensiveness, completeness, correctness) on the given observations, partitions, import edges, and entity-level coverage facts. */
export const evaluateQualityProgram = (
  lion: Lion,
  observations: readonly (readonly [string, number])[],
  partitions: readonly (readonly [string, number, number, number])[],
  importEdges: readonly (readonly [string, string])[],
  grounded: GroundedCoverageInput
): Effect.Effect<QualityProofBundle, string> => {
  const modelForms = (
    JSON.parse(readFileSync(MODEL_PATH, "utf8")) as readonly unknown[]
  ).slice(1);
  const proofForms = (
    JSON.parse(readFileSync(PROOF_PATH, "utf8")) as readonly unknown[]
  ).slice(1);
  const facts: unknown[] = [];
  for (const obs of observations) {
    facts.push(["metric_observation", ["quote", obs[0]], round4(obs[1])]);
  }
  for (const part of partitions) {
    facts.push([
      "universe_partition",
      ["quote", part[0]],
      part[1],
      part[2],
      part[3],
    ]);
  }
  for (const edge of importEdges) {
    facts.push(["import_edge", ["quote", edge[0]], ["quote", edge[1]]]);
  }
  for (const dir of grounded.topDirs) {
    facts.push(["repo_top_dir", ["quote", dir]]);
  }
  for (const pkg of grounded.packages) {
    facts.push(["repo_package", ["quote", pkg]]);
  }
  for (const rf of grounded.files) {
    facts.push([
      "repo_file",
      ["quote", rf.path],
      ["quote", rf.topDir],
      ["quote", rf.ext],
    ]);
  }
  for (const sym of grounded.langSymbols) {
    facts.push(["repo_lang_symbol", ["quote", sym[0]], ["quote", sym[1]]]);
  }
  for (const af of grounded.analyzedFiles) {
    facts.push(["analyzed_file", ["quote", af[0]], ["quote", af[1]]]);
  }
  for (const nc of grounded.accountedNonCode) {
    facts.push(["accounted_non_code", ["quote", nc[0]], ["quote", nc[1]]]);
  }
  for (const asym of grounded.analyzedLangSymbols) {
    facts.push([
      "analyzed_lang_symbol",
      ["quote", asym[0]],
      ["quote", asym[1]],
    ]);
  }
  const program = [
    "begin",
    ...modelForms,
    facts.length > 0 ? ["fact", ...facts] : "ok",
    ...proofForms,
  ];
  return Effect.flatMap(evaluate(lion, program), (outcome) =>
    outcome.ok
      ? Effect.succeed(outcome.value as QualityProofBundle)
      : Effect.fail(outcome.error)
  );
};

const computeCyclicFilesInLion = (
  lion: Lion,
  importEdges: readonly (readonly [string, string])[]
): Effect.Effect<readonly string[], string> => {
  if (importEdges.length === 0) {
    return Effect.succeed([]);
  }
  const edgeFacts = importEdges.map((e) => [
    "import_edge",
    ["quote", e[0]],
    ["quote", e[1]],
  ]);
  const prog = [
    "begin",
    ["relation", "import_edge", ["from", "to"]],
    ["fact", ...edgeFacts],
    ["relation", "scc_m", ["f", "c"]],
    [
      "rule",
      ["scc_m", "?f", "?c"],
      ["graph/stronglyConnected", "import_edge", "?f", "?c"],
    ],
    ["relation", "cyc_f", ["f"]],
    [
      "rule",
      ["cyc_f", "?f"],
      ["scc_m", "?f", "?c"],
      ["scc_m", "?g", "?c"],
      ["not", ["=", "?f", "?g"]],
    ],
    ["find", "?f", ["cyc_f", "?f"]],
  ];
  return Effect.flatMap(evaluate(lion, prog), (outcome) =>
    outcome.ok
      ? Effect.succeed(outcome.value as readonly string[])
      : Effect.fail(outcome.error)
  );
};

/** Runs the full 6-cell literal and conceptual quality measurement and grounded entity-level Lion formal proof across the entire repository. */
export const measureQuality = (
  repoRoot: string = REPOSITORY
): Effect.Effect<QualityReport, string> => {
  return Effect.flatMap(load(join(repoRoot, CORE)), (lion) => {
    const inventory = walkWholeRepoInventory(repoRoot);
    const nonTestTs = listNonTestPackageTs(repoRoot);
    const specRelPaths = walkRepoFiles(repoRoot, "specs").filter((p) =>
      p.endsWith(".lion.json")
    );
    const tsAnalysis = analyzeTypeScriptCorpus(repoRoot, nonTestTs);
    const specAnalysis = analyzeSpecCorpus(
      repoRoot,
      specRelPaths,
      tsAnalysis.importedSymbolsByTarget
    );
    const primaryAnalyzed = new Set<string>([...nonTestTs, ...specRelPaths]);
    const auxAnalysis = analyzeAuxiliaryImplementations(
      repoRoot,
      inventory,
      primaryAnalyzed
    );
    const coreSources = inWorkingTree(CORE);
    const conceptual = analyzeConceptualCorpus(
      repoRoot,
      coreSources,
      lion.stdlib,
      specRelPaths
    );
    const docsFiles = walkRepoFiles(repoRoot, "docs-model").filter((p) =>
      p.endsWith(".json")
    );
    const historyFiles = walkRepoFiles(repoRoot, "history/notes").filter((p) =>
      p.endsWith(".json")
    );
    const capProbeFiles = walkRepoFiles(
      repoRoot,
      "research/probes/capabilities"
    ).filter((p) => p.endsWith(".json"));
    const allRecords = [...docsFiles, ...historyFiles];
    const validRecords = countValidJsonFiles(repoRoot, allRecords);
    const validCapProbes = countValidJsonFiles(repoRoot, capProbeFiles);
    const policyFiles = collectPolicyProgramFiles(repoRoot);
    const langSymbols: (readonly [string, string])[] = [];
    for (const entry of Object.entries(lion.stdlib)) {
      if (typeof entry[1] === "function") {
        langSymbols.push(["stdlib", entry[0]]);
      }
    }
    for (const formName of lion.forms ?? []) {
      langSymbols.push(["special-form", formName]);
    }
    for (const errName of lion.errors) {
      langSymbols.push(["error-kind", String(errName)]);
    }
    const allAnalyzedFiles: (readonly [string, string])[] = [];
    for (const p of nonTestTs) {
      allAnalyzedFiles.push([p, "ts-impl-ast"]);
    }
    for (const p of specRelPaths) {
      allAnalyzedFiles.push([p, "spec-ast-and-cohesion"]);
    }
    for (const pair of auxAnalysis.analyzedFiles) {
      allAnalyzedFiles.push(pair);
    }
    return Effect.flatMap(runGrid(lion), (cells) =>
      Effect.flatMap(messageRules(lion, messagesIn(coreSources)), (msgModel) =>
        Effect.flatMap(
          evaluateRepoPolicy(
            lion,
            loadPolicyProgram(repoRoot),
            collectRepoFacts(repoRoot, lion)
          ),
          (policyReport) =>
            Effect.flatMap(
              computeCyclicFilesInLion(lion, tsAnalysis.importEdges),
              (cyclicFiles) => {
                const gridSum = summarize(cells);
                const gridTotal = gridSum.same + gridSum.exceptions;
                const liveMsgs = msgModel.topics.reduce(
                  (s, t) => s + t.messages,
                  0
                );
                const liveRules = msgModel.topics.reduce(
                  (s, t) => s + t.rules,
                  0
                );
                const excessWordings = Math.max(0, liveMsgs - liveRules);
                const splitRedundant = conceptual.topicSplits.reduce(
                  (s, g) => s + (g.topics.length - 1),
                  0
                );
                const violatingKinds = new Set<string>(
                  policyReport.violations.map((v) => v.kind)
                ).size;
                const policyTotal = Math.max(
                  policyFiles.length,
                  violatingKinds
                );
                const syncTotal =
                  liveMsgs + (msgModel.gone.length + capProbeFiles.length);
                const syncFlagged =
                  msgModel.unread.length +
                  (msgModel.gone.length +
                    (msgModel.unstated.length +
                      (msgModel.toUnify.length +
                        (capProbeFiles.length - validCapProbes))));
                const syncFlaggedClamped = Math.min(syncTotal, syncFlagged);
                const stdlibFlagged = Math.min(
                  conceptual.stdlibFunctionsTotal,
                  conceptual.stdlibInconsistencies.length
                );
                const nsUnity =
                  (conceptual.meanNamespaceUnity +
                    consistencyRatio(
                      conceptual.docsQuadrantsCovered,
                      conceptual.docsQuadrantsTotal
                    )) /
                  2;
                const combinedRedundantCode =
                  tsAnalysis.redundantFunctions +
                  auxAnalysis.redundantScriptFunctions;
                const combinedNonTrivialCode =
                  tsAnalysis.nonTrivialFunctions +
                  (auxAnalysis.nonTrivialScriptFunctions +
                    auxAnalysis.pythonFunctions);
                const metrics: readonly QualityMetricEntry[] = [
                  {
                    axis: "literal",
                    id: "spec-ast-clone-rate",
                    quality: "redundancy",
                    value: redundancyRatio(
                      specAnalysis.redundantFunctions,
                      specAnalysis.nonTrivialFunctions
                    ),
                  },
                  {
                    axis: "literal",
                    id: "ts-ast-clone-rate",
                    quality: "redundancy",
                    value: redundancyRatio(
                      combinedRedundantCode,
                      combinedNonTrivialCode
                    ),
                  },
                  {
                    axis: "literal",
                    id: "duplicate-export-name-rate",
                    quality: "redundancy",
                    value: redundancyRatio(
                      specAnalysis.redundantExportOwners,
                      specAnalysis.totalExportedFunctions
                    ),
                  },
                  {
                    axis: "conceptual",
                    id: "message-wording-excess-rate",
                    quality: "redundancy",
                    value: redundancyRatio(excessWordings, liveMsgs),
                  },
                  {
                    axis: "conceptual",
                    id: "topic-split-redundancy-rate",
                    quality: "redundancy",
                    value: redundancyRatio(
                      splitRedundant,
                      conceptual.messageTopicsTotal
                    ),
                  },
                  {
                    axis: "conceptual",
                    id: "unextracted-surface-rate",
                    quality: "redundancy",
                    value: redundancyRatio(
                      tsAnalysis.handwrittenFiles,
                      tsAnalysis.nonTestFiles
                    ),
                  },
                  {
                    axis: "literal",
                    id: "policy-invariant-pass-rate",
                    quality: "consistency",
                    value: consistencyRatio(
                      policyTotal - violatingKinds,
                      policyTotal
                    ),
                  },
                  {
                    axis: "literal",
                    id: "spec-schema-conformance-rate",
                    quality: "consistency",
                    value: consistencyRatio(
                      specAnalysis.conformingSpecs,
                      specAnalysis.totalSpecs
                    ),
                  },
                  {
                    axis: "literal",
                    id: "history-and-docs-conformance-rate",
                    quality: "consistency",
                    value: consistencyRatio(validRecords, allRecords.length),
                  },
                  {
                    axis: "conceptual",
                    id: "interop-grid-agreement-rate",
                    quality: "consistency",
                    value: consistencyRatio(gridSum.same, gridTotal),
                  },
                  {
                    axis: "conceptual",
                    id: "stdlib-naming-symmetry-rate",
                    quality: "consistency",
                    value: consistencyRatio(
                      conceptual.stdlibFunctionsTotal - stdlibFlagged,
                      conceptual.stdlibFunctionsTotal
                    ),
                  },
                  {
                    axis: "conceptual",
                    id: "message-and-research-sync-rate",
                    quality: "consistency",
                    value: consistencyRatio(
                      syncTotal - syncFlaggedClamped,
                      syncTotal
                    ),
                  },
                  {
                    axis: "literal",
                    id: "functional-module-cohesion",
                    quality: "cohesion",
                    value: specAnalysis.meanFunctionalCohesion,
                  },
                  {
                    axis: "literal",
                    id: "acyclic-dependency-cohesion",
                    quality: "cohesion",
                    value: consistencyRatio(
                      tsAnalysis.nonTestFiles - cyclicFiles.length,
                      tsAnalysis.nonTestFiles
                    ),
                  },
                  {
                    axis: "literal",
                    id: "package-modularity-cohesion",
                    quality: "cohesion",
                    value: tsAnalysis.modularityScore,
                  },
                  {
                    axis: "conceptual",
                    id: "topic-locality-cohesion",
                    quality: "cohesion",
                    value: conceptual.meanTopicLocality,
                  },
                  {
                    axis: "conceptual",
                    id: "file-conceptual-purity",
                    quality: "cohesion",
                    value: conceptual.meanFilePurity,
                  },
                  {
                    axis: "conceptual",
                    id: "namespace-spec-unity",
                    quality: "cohesion",
                    value: nsUnity,
                  },
                ];
                const partitions: readonly (readonly [
                  string,
                  number,
                  number,
                  number,
                ])[] = [
                  [
                    "whole-repo-files",
                    inventory.files.length,
                    allAnalyzedFiles.length,
                    auxAnalysis.accountedNonCode.length,
                  ],
                  [
                    "spec-non-trivial-functions",
                    specAnalysis.nonTrivialFunctions,
                    specAnalysis.nonTrivialFunctions -
                      specAnalysis.redundantFunctions,
                    specAnalysis.redundantFunctions,
                  ],
                  [
                    "handwritten-and-script-functions",
                    combinedNonTrivialCode,
                    combinedNonTrivialCode - combinedRedundantCode,
                    combinedRedundantCode,
                  ],
                  [
                    "non-test-ts-files",
                    tsAnalysis.nonTestFiles,
                    tsAnalysis.generatedFiles,
                    tsAnalysis.handwrittenFiles,
                  ],
                  [
                    "spec-files",
                    specAnalysis.totalSpecs,
                    specAnalysis.conformingSpecs,
                    specAnalysis.totalSpecs - specAnalysis.conformingSpecs,
                  ],
                  [
                    "interop-grid-cells",
                    gridTotal,
                    gridSum.same,
                    gridSum.exceptions,
                  ],
                  [
                    "stdlib-functions",
                    conceptual.stdlibFunctionsTotal,
                    conceptual.stdlibFunctionsTotal - stdlibFlagged,
                    stdlibFlagged,
                  ],
                  [
                    "module-acyclicity",
                    tsAnalysis.nonTestFiles,
                    tsAnalysis.nonTestFiles - cyclicFiles.length,
                    cyclicFiles.length,
                  ],
                  [
                    "message-and-probe-sync",
                    syncTotal,
                    syncTotal - syncFlaggedClamped,
                    syncFlaggedClamped,
                  ],
                ];
                const obsPairs = metrics.map(
                  (m) => [m.id, m.value] as readonly [string, number]
                );
                const grounded: GroundedCoverageInput = {
                  accountedNonCode: auxAnalysis.accountedNonCode,
                  analyzedFiles: allAnalyzedFiles,
                  analyzedLangSymbols: langSymbols,
                  files: inventory.files,
                  langSymbols,
                  packages: inventory.packages,
                  topDirs: inventory.topDirs,
                };
                return Effect.map(
                  evaluateQualityProgram(
                    lion,
                    obsPairs,
                    partitions,
                    tsAnalysis.importEdges,
                    grounded
                  ),
                  (proof) => {
                    const cellMap = new Map<string, number>();
                    for (const c of proof.cells) {
                      cellMap.set(`${c.axis}/${c.quality}`, c.score);
                    }
                    const health = round4(
                      unifiedHealthScore(
                        cellMap.get("literal/redundancy") ?? 0,
                        cellMap.get("conceptual/redundancy") ?? 0,
                        cellMap.get("literal/consistency") ?? 1,
                        cellMap.get("conceptual/consistency") ?? 1,
                        cellMap.get("literal/cohesion") ?? 1,
                        cellMap.get("conceptual/cohesion") ?? 1
                      )
                    );
                    return {
                      auxiliary: auxAnalysis,
                      cells: proof.cells,
                      conceptual,
                      cyclicImportFiles: proof.cyclicImportFiles,
                      metrics,
                      proof,
                      spec: specAnalysis,
                      ts: tsAnalysis,
                      unifiedHealth: health,
                    };
                  }
                );
              }
            )
        )
      )
    );
  });
};

/** Formats the 6-cell quality scorecard, grounded repository coverage proof inventory, hotspots, and formal Lion proof summary. */
export const formatQualityReport = (
  report: QualityReport,
  top = 5,
  showProofDetails = false
): string => {
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  const sortedCells = [...report.cells].sort((a, b) =>
    `${a.axis}/${a.quality}`.localeCompare(`${b.axis}/${b.quality}`)
  );
  const cellRows = [
    ["  cell", "goal", "score", "exact", "metrics"],
    ...sortedCells.map((c) => [
      `  ${c.axis} / ${c.quality}`,
      c.quality === "redundancy" ? "minimize -> 0%" : "maximize -> 100%",
      pct(c.score),
      c.exact,
      String(c.count),
    ]),
  ];
  const metricRows = [
    ["  metric", "cell", "value"],
    ...report.metrics.map((m) => [
      `  ${m.id}`,
      `${m.axis}/${m.quality}`,
      pct(m.value),
    ]),
  ];
  const pr = report.proof.proofs;
  const cov = report.proof.coverage;
  const repoResidual = partitionResidual(
    cov.totalRepoFiles,
    cov.totalAnalyzedFiles,
    cov.totalNonCodeFiles
  );
  const compGap = coverageCompletenessGap(
    6,
    6 - report.proof.uncoveredCells.length,
    12,
    12 - report.proof.uncoveredLayers.length,
    cov.totalPackages,
    cov.analyzedPackages
  );
  const lines: string[] = [
    `Lion 6-Cell Quality Scorecard (Unified Pareto Health: ${pct(report.unifiedHealth)})`,
    table(cellRows),
    "",
    "18 Metrics across 6 cells, 12 artifact layers, and all discovered packages & implementations:",
    table(metricRows),
    "",
    "Grounded Whole-Repo Coverage Inventory (derived in Lion from live filesystem):",
    `  repository files accounted for: ${cov.totalAnalyzedFiles} analyzed + ${cov.totalNonCodeFiles} justified non-code = ${cov.totalRepoFiles} / ${cov.totalRepoFiles} (unaccounted: ${report.proof.unaccountedRepoFiles.length}, residual: ${repoResidual}, gap: ${compGap})`,
    `  implementation files analyzed:  ${cov.totalImplFiles} / ${cov.totalImplFiles} across TS, JS/MJS, Python, Lion specs & JSON models (unchecked: ${report.proof.uncheckedImplFiles.length}, illegally excluded: ${report.proof.illegallyExcludedImpls.length})`,
    `  workspace packages checked:     ${cov.analyzedPackages} / ${cov.totalPackages} (unchecked: ${report.proof.uncheckedPackages.length})`,
    `  top-level directories covered:  ${cov.coveredTopDirs} / ${cov.totalTopDirs} (unchecked: ${report.proof.uncheckedTopDirs.length})`,
    `  Lion specs & core symbols:      ${cov.totalSpecs} specs (unchecked: ${report.proof.uncheckedSpecs.length}), ${cov.totalLangSymbols} core language symbols (unchecked: ${report.proof.uncheckedLangSymbols.length})`,
    "",
    "Lion Formal Proof (zero-solver proof/valid?):",
    `  comprehensiveness: ${pr.comprehensiveness.holds ? "PROVED & VALID" : "FAILED"} (${pr.comprehensiveness.obligations.length} obligations)`,
    `  completeness:      ${pr.completeness.holds ? "PROVED & VALID" : "FAILED"} (${pr.completeness.obligations.length} obligations)`,
    `  correctness:       ${pr.correctness.holds ? "PROVED & VALID" : "FAILED"} (${pr.correctness.obligations.length} obligations)`,
  ];
  if (showProofDetails) {
    for (const ob of pr.comprehensiveness.obligations) {
      lines.push(
        `    [comprehensiveness] ${ob.name}: proved=${ob.proved} valid=${ob.valid}`
      );
    }
    for (const ob of pr.completeness.obligations) {
      lines.push(
        `    [completeness]      ${ob.name}: proved=${ob.proved} valid=${ob.valid}`
      );
    }
    for (const ob of pr.correctness.obligations) {
      lines.push(
        `    [correctness]       ${ob.name}: proved=${ob.proved} valid=${ob.valid}`
      );
    }
  }
  lines.push("", `Top hotspots (limit ${top}):`);
  lines.push(
    `  Cross-spec AST clones: ${report.spec.cloneGroups.length} groups (${report.spec.redundantFunctions} redundant functions)`
  );
  for (const g of report.spec.cloneGroups.slice(0, top)) {
    lines.push(
      `    - ${g.count}x (${g.nodes} nodes): ${(g.items.map((i) => `${i.location}#${i.name}`)).join(", ")}`
    );
  }
  lines.push(
    `  Handwritten TS AST clones: ${report.ts.cloneGroups.length} groups (${report.ts.redundantFunctions} redundant functions)`
  );
  for (const g of report.ts.cloneGroups.slice(0, top)) {
    lines.push(
      `    - ${g.count}x (${g.nodes} nodes): ${(g.items.map((i) => `${i.location}#${i.name}`)).join(", ")}`
    );
  }
  lines.push(
    `  JS/MJS script clones (skills/history/research): ${report.auxiliary.scriptCloneGroups.length} groups (${report.auxiliary.redundantScriptFunctions} redundant functions), Python defs: ${report.auxiliary.pythonFunctions}`
  );
  for (const g of report.auxiliary.scriptCloneGroups.slice(0, top)) {
    lines.push(
      `    - ${g.count}x (${g.nodes} nodes): ${(g.items.map((i) => `${i.location}#${i.name}`)).join(", ")}`
    );
  }
  lines.push(
    `  Circular runtime import SCC files: ${report.cyclicImportFiles.length} (Newman-Girvan Q=${report.ts.modularityQ.toFixed(4)}, internal=${pct(report.ts.internalEdgeRatio)})`
  );
  lines.push(
    `  Advisory component cohesion: ${report.ts.gravityWells.length} non-exposed gravity wells (fan-in >= 3), ${report.ts.splitClusters.length} CNM split-cluster candidates (Q >= 0.30)`
  );
  lines.push(
    `  Functional-LCOM4 mean cohesion: ${pct(report.spec.meanFunctionalCohesion)} (vs naive OOP LCOM4: ${pct(report.spec.meanNaiveCohesion)})`
  );
  lines.push(
    `  Stdlib naming inconsistencies: ${report.conceptual.stdlibInconsistencies.length} -> ${report.conceptual.stdlibInconsistencies.join(", ")}`
  );
  lines.push(
    `  Conceptual topic splits: ${report.conceptual.topicSplits.length} -> ${(report.conceptual.topicSplits.map((s) => s.topics.join("/"))).join(", ")}`
  );
  return lines.join("\n");
};

/** Executes the quality CLI with parsed options and exits non-zero if any formal Lion proof fails. */
export const runQualityCli = async (
  options: QualityCliOptions
): Promise<void> => {
  const report = await Effect.runPromise(measureQuality(REPOSITORY));
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatQualityReport(report, options.top, options.proof));
  }
  const pr = report.proof.proofs;
  if (
    !(
      pr.comprehensiveness.holds &&
      pr.completeness.holds &&
      pr.correctness.holds
    )
  ) {
    process.exitCode = 1;
  }
  if (options.attestDir !== undefined) {
    const att = await Effect.runPromise(
      createQualityProofEnvelope(report, { writeDir: options.attestDir })
    );
    if (!att.bundle.ok) {
      process.exitCode = 1;
    }
  }
};

/** Creates and verifies a signed Ed25519 ProofEnvelope and lion check-certificate release certificate over the 6-cell QualityReport using ephemeral or env signing keys. */
export const createQualityProofEnvelope = (
  report: QualityReport,
  options: {
    readonly issuer?: string;
    readonly keyPair?: SigningKeyPair;
    readonly writeDir?: string;
  } = {}
): Effect.Effect<
  {
    readonly bundle: SignedAttestationBundle;
    readonly written?: WrittenAttestationFiles;
  },
  unknown
> => {
  return Effect.gen(function* () {
    const db = new LogicDatabase();
    const pr = report.proof.proofs;
    const allHolds =
      pr.comprehensiveness.holds &&
      pr.completeness.holds &&
      pr.correctness.holds;
    const summary = {
      allProofsHold: allHolds,
      metricCount: report.metrics.length,
      unifiedHealth: report.unifiedHealth,
    };
    const entry = yield* buildAttestationCertEntry(
      "quality-6-cell-proof",
      summary,
      allHolds ? "proven" : "failed"
    );
    const previewEnvelope = yield* createProofEnvelope({
      database: db,
      issuer: options.issuer ?? "lion-quality",
      query: ["quality_6_cell"],
      result: summary,
    });
    const bundle = yield* createAndVerifyAttestationBundle({
      artifactPayload: summary,
      database: db,
      entries: [entry],
      issuer: options.issuer ?? "lion-quality",
      ...(options.keyPair === undefined ? {} : { keyPair: options.keyPair }),
      kind: "quality",
      meta: { previewHash: previewEnvelope.payloadHash },
      query: ["quality_6_cell"],
      result: summary,
    });
    if (options.writeDir !== undefined) {
      return {
        bundle,
        written: writeAndCheckAttestationBundle(
          options.writeDir,
          "quality-attestation",
          bundle
        ),
      };
    }
    return { bundle };
  });
};
