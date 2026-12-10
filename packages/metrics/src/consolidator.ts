/**
 * Live whole-repo Power-Density measurement, executable Capability Manifest evaluator, 4-miner consolidation opportunity engine, 6x5 MAP-Elites Consolidation Frontier, strict keep-or-revert verifier, and zero-click Conductor drainer.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { computeSupervisionProgress } from "@lionlang/rex";
import {
  auditCommandSurface,
  type CommandSurfaceAuditReport,
} from "./command-surface.ts";
import {
  CONSOLIDATION_COOLDOWN_MS,
  CONSOLIDATION_FRONTIER_CELLS,
  classifyConsolidationOutcome,
  computeComplexityVectorScore,
  computeConsolidationRoi,
  computePowerDensityScore,
  isParetoSimplification,
  isZeroLossRefinement,
  MAX_ACTIVE_CONSOLIDATION_TASKS,
  MIN_CONSOLIDATION_ROI,
  shouldAutoTightenRatchet,
  shouldQueueConsolidationOpportunity,
} from "./consolidator-kernel.ts";
import { normalizeBranchSlug } from "./merge-queue-recovery.ts";
import { readOpsAppSourceBundle } from "./ops-app-loader.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";

export interface CapabilityManifestEntry {
  readonly anchor: string;
  readonly id: string;
  readonly kind: "dir-min-files" | "file-marker";
  readonly layer: string;
  readonly minFiles?: number | undefined;
  readonly target: string;
  readonly title: string;
}

export interface CapabilityKeepDistinctEntry {
  readonly id: string;
  readonly reason: string;
}

export interface CapabilityManifestFile {
  readonly capabilities: readonly CapabilityManifestEntry[];
  readonly description: string;
  readonly keepDistinct: readonly CapabilityKeepDistinctEntry[];
  readonly layers: readonly string[];
  readonly minCapabilityFloor: number;
  readonly operators: readonly string[];
  readonly version: number;
}

export interface CapabilityEvaluationResult {
  readonly corpusTaskCount: number;
  readonly minCapabilityFloor: number;
  readonly missingCapabilities: readonly string[];
  readonly totalCapabilities: number;
  readonly verifiedCapabilities: number;
  readonly witnessedDistinctIds: readonly string[];
  readonly zeroLossHolds: boolean;
  readonly zeroLossIntegrityPct: number;
}

export interface WholeRepoComplexityVector {
  readonly cognitiveUnits: number;
  readonly compressedAstKb: number;
  readonly deadSurfaceCount: number;
  readonly normalizedComplexityUnits: number;
  readonly opsAppBytes: number;
  readonly opsCardCount: number;
  readonly opsTableCount: number;
  readonly rawBytes: number;
  readonly schemaOverlapCount: number;
  readonly totalFiles: number;
  readonly uiDuplicationCount: number;
}

export interface ConsolidationOpportunity {
  readonly autoLandEligible: boolean;
  readonly blastRadiusFiles: number;
  readonly evidence: string;
  readonly id: string;
  readonly layer: string;
  readonly operator: string;
  readonly predictedDeltaC: number;
  readonly predictedDeltaP: number;
  readonly roi: number;
  readonly title: string;
  readonly witnessed: boolean;
}

export interface ConsolidationFrontierCell {
  readonly clean: boolean;
  readonly layer: string;
  readonly operator: string;
  readonly opportunities: number;
}

export interface OpsConsolidationSummary {
  readonly activeOpportunityCount: number;
  readonly cleanFrontierCells: number;
  readonly complexityVector: WholeRepoComplexityVector;
  readonly corpusTaskCount: number;
  readonly frontier: readonly ConsolidationFrontierCell[];
  readonly frontierCoveragePct: number;
  readonly opportunities: readonly ConsolidationOpportunity[];
  readonly powerDensityScore: number;
  readonly surfaceParsimony?: CommandSurfaceAuditReport | undefined;
  readonly totalFrontierCells: number;
  readonly totalManifestCapabilities: number;
  readonly verifiedCapabilities: number;
  readonly zeroLossHolds: boolean;
  readonly zeroLossIntegrityPct: number;
}

export interface ConsolidationGateSignals {
  readonly failedChecks: number;
  readonly mutKilledAfter: number;
  readonly mutKilledBefore: number;
  readonly proofFailures: number;
  readonly worstOtherLayerDelta: number;
}

export interface ConsolidationVerifyReport {
  readonly afterPowerDensity: number;
  readonly beforePowerDensity: number;
  readonly deltaCapabilities: number;
  readonly deltaComplexity: number;
  readonly details: string;
  readonly outcome:
    | "keep_and_ratchet"
    | "revert_capability_loss"
    | "revert_no_simplification"
    | "revert_smuggling";
  readonly shouldTightenRatchet: boolean;
  readonly zeroLossHolds: boolean;
}

export interface ConsolidationDrainResult {
  readonly deduplicated: number;
  readonly enqueuedTaskIds: readonly string[];
  readonly skippedCapped: number;
  readonly skippedLowRoi: number;
  readonly skippedWitnessed: number;
}

export const CONSOLIDATION_LAYERS: readonly string[] = [
  "core_language",
  "compiler_specs",
  "unified_db_schema",
  "cli_mcp",
  "mission_control_ui",
  "docs_verification",
];

export const CONSOLIDATION_OPERATORS: readonly string[] = [
  "dead_surface_removal",
  "schema_unification",
  "ui_single_home_collapse",
  "general_rule_replacement",
  "clone_boilerplate_folding",
];

const SKIP_SCAN_DIRS = new Set<string>([
  "node_modules",
  "dist",
  "dist-ssr",
  ".git",
  ".turbo",
  ".cache",
  "out",
  "coverage",
  "tests",
]);

const BRANCH_TOKEN_RE = /\b(?:if|cond|switch|for|while|catch)\b|\?\s/g;

const REV_SUFFIX_RE = /^[0-9]+$/;

const CONSOLIDATION_LAST_DRAIN_BY_ROOT = new Map<string, number>();

const CONSOLIDATION_SUMMARY_CACHE = new Map<
  string,
  { readonly atMs: number; readonly summary: OpsConsolidationSummary }
>();

/** Counts .json files recursively under dirPath. */
const countJsonFilesRecursive = (dirPath: string): number => {
  if (!existsSync(dirPath)) {
    return 0;
  }
  let total = 0;
  const stack = [dirPath] as string[];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined) {
      continue;
    }
    const entries = readdirSync(cur, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith(".json")) {
        total += 1;
      }
    }
  }
  return total;
};

/** Collects sorted non-test source files matching suffix under dirPath. */
const collectCodeFilesRecursive = (
  dirPath: string,
  suffix: string
): string[] => {
  const out = [] as string[];
  if (!existsSync(dirPath)) {
    return out;
  }
  const stack = [dirPath] as string[];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined) {
      continue;
    }
    const entries = readdirSync(cur, { withFileTypes: true });
    for (const entry of entries) {
      const name = entry.name;
      if (SKIP_SCAN_DIRS.has(name)) {
        continue;
      }
      const full = join(cur, name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (
        name.endsWith(suffix) &&
        !name.endsWith(".test.ts") &&
        !name.endsWith(".test.tsx") &&
        !name.endsWith(".d.ts")
      ) {
        out.push(full);
      }
    }
  }
  out.sort();
  return out;
};

/** Counts non-overlapping literal occurrences of needle in haystack. */
const countOccurrences = (haystack: string, needle: string): number => {
  if (needle.length === 0) {
    return 0;
  }
  return haystack.split(needle).length - 1;
};

/** Evaluates policy/capabilities-manifest.json and packages/metrics/corpus/tasks live against disk to compute verified capability count P(R) and the hard zero-loss floor. */
export const evaluateCapabilityManifest = (
  repoRoot: string
): CapabilityEvaluationResult => {
  const root = resolve(repoRoot);
  const manifestPath = join(root, "policy/capabilities-manifest.json");
  const corpusTaskCount = countJsonFilesRecursive(
    join(root, "packages/metrics/corpus/tasks")
  );
  if (!existsSync(manifestPath)) {
    return {
      corpusTaskCount,
      minCapabilityFloor: 1,
      missingCapabilities: ["policy/capabilities-manifest.json"],
      totalCapabilities: 0,
      verifiedCapabilities: 0,
      witnessedDistinctIds: [],
      zeroLossHolds: false,
      zeroLossIntegrityPct: 0,
    };
  }
  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8")
  ) as CapabilityManifestFile;
  const missing = [] as string[];
  let verified = 0;
  for (const cap of manifest.capabilities) {
    const full = join(root, cap.target);
    if (cap.kind === "dir-min-files") {
      const cnt = countJsonFilesRecursive(full);
      const minReq = cap.minFiles ?? 1;
      if (cnt >= minReq) {
        verified += 1;
      } else {
        missing.push(cap.id);
      }
    } else if (
      existsSync(full) &&
      readFileSync(full, "utf8").includes(cap.anchor)
    ) {
      verified += 1;
    } else {
      missing.push(cap.id);
    }
  }
  const total = manifest.capabilities.length;
  const floor = manifest.minCapabilityFloor ?? 1;
  const witnessed = (manifest.keepDistinct ?? []).map((w) => w.id);
  const zeroLossHolds = missing.length === 0 && verified >= floor;
  return {
    corpusTaskCount,
    minCapabilityFloor: floor,
    missingCapabilities: missing,
    totalCapabilities: total,
    verifiedCapabilities: verified,
    witnessedDistinctIds: witnessed,
    zeroLossHolds,
    zeroLossIntegrityPct: computeSupervisionProgress(verified, total),
  };
};

/** Runs deterministic whole-repo consolidation miners (Dead-Surface, UI Single-Home, Schema Unification, Drift/Hotspot Folding) grounded on disk, honoring keepDistinct witnesses. */
export const mineConsolidationOpportunities = (
  repoRoot: string,
  witnessedIds: readonly string[] = []
): readonly ConsolidationOpportunity[] => {
  const root = resolve(repoRoot);
  const witnessSet = new Set<string>(witnessedIds);
  const opps = [] as ConsolidationOpportunity[];
  const pushOpp = (
    id: string,
    layer: string,
    operator: string,
    title: string,
    evidence: string,
    predictedDeltaC: number,
    predictedDeltaP: number,
    blastRadiusFiles: number,
    autoLandEligible: boolean
  ) => {
    const wit = witnessSet.has(id);
    const roi = computeConsolidationRoi(
      predictedDeltaC,
      predictedDeltaP,
      blastRadiusFiles
    );
    return opps.push({
      autoLandEligible,
      blastRadiusFiles,
      evidence,
      id,
      layer,
      operator,
      predictedDeltaC,
      predictedDeltaP,
      roi,
      title,
      witnessed: wit,
    });
  };
  const appPath = join(root, "packages/metrics/ops/app.lion.json");
  const appSrc = existsSync(appPath)
    ? readOpsAppSourceBundle(root).combinedText
    : "";
  const opsUiPath = join(root, "packages/metrics/src/ops-ui.ts");
  const opsUiSrc = existsSync(opsUiPath) ? readFileSync(opsUiPath, "utf8") : "";
  if (appSrc.includes("workerWatch") || appSrc.includes("workerOnce")) {
    pushOpp(
      "ops-dead-worker-toggles",
      "mission_control_ui",
      "dead_surface_removal",
      "Remove dead workerWatch/workerOnce toggles ignored by auto-drain",
      "app.lion.json renders workerWatch/workerOnce toggles never read by buildOpsAutoDrainCmdArgs",
      80,
      0,
      2,
      true
    );
  }
  if (
    appSrc.includes("Auto-dispatched") ||
    appSrc.includes("Audit required · Auto-cleaned")
  ) {
    pushOpp(
      "ops-ghost-static-columns",
      "mission_control_ui",
      "dead_surface_removal",
      "Remove static placeholder action columns left behind by zero-click cleanup",
      "app.lion.json renders static Auto-dispatched / Audit required · Auto-cleaned columns",
      70,
      0,
      1,
      true
    );
  }
  if (appSrc.includes("ops/budget_alert")) {
    pushOpp(
      "ops-legacy-usd-budget-rules",
      "mission_control_ui",
      "dead_surface_removal",
      "Remove retired USD cent-cap ops/budget_alert Datalog rules",
      "app.lion.json still asserts legacy USD spend cap alerts in uncapped subscription mode",
      45,
      0,
      2,
      true
    );
  }
  if (countOccurrences(appSrc, "build_agent_activity_section") > 2) {
    pushOpp(
      "ops-duplicate-agent-activity-section",
      "mission_control_ui",
      "ui_single_home_collapse",
      "Give Full Live Agent Activity a single canonical home on Workers tab",
      "build_agent_activity_section is rendered verbatim on both Overview and Workers tabs",
      140,
      0,
      1,
      false
    );
  }
  if (appSrc.includes("ops-ov-runs-table")) {
    pushOpp(
      "ops-duplicate-overview-runs-table",
      "mission_control_ui",
      "ui_single_home_collapse",
      "Remove duplicate Recent Worker Runs table from Overview (canonical home: Workers)",
      "ops-ov-runs-table duplicates ops-runs-table (165 worker runs) on Overview",
      110,
      0,
      1,
      false
    );
  }
  if (countOccurrences(appSrc, '"Intent Alignment"') > 1) {
    pushOpp(
      "ops-duplicate-alignment-kpis",
      "mission_control_ui",
      "ui_single_home_collapse",
      "Collapse duplicate Intent Alignment and First-Pass QA KPI cards on Overview",
      "Overview stacks two adjacent KPI cards repeating Intent Alignment and First-Pass QA",
      90,
      0,
      1,
      false
    );
  }
  if (appSrc.includes("ops-w-effort")) {
    pushOpp(
      "ops-redundant-effort-selector",
      "mission_control_ui",
      "schema_unification",
      "Derive reasoning effort from Model selector instead of duplicate effort picker",
      "Workers config renders both Model (with effort in label) and separate Reasoning Effort select",
      55,
      0,
      2,
      true
    );
  }
  if (
    appSrc.includes("ops-worker-leases-table") &&
    appSrc.includes("ops-active-workers-table")
  ) {
    pushOpp(
      "ops-duplicate-worker-leases-table",
      "mission_control_ui",
      "ui_single_home_collapse",
      "Merge redundant Active Worker Leases table into Active Workers",
      "Workers tab renders Active Workers and Active Worker Leases showing identical active tasks",
      85,
      0,
      1,
      false
    );
  }
  if (opsUiSrc.includes('if (tab === "merge")')) {
    pushOpp(
      "ops-legacy-merge-tab-fingerprint",
      "cli_mcp",
      "dead_surface_removal",
      "Normalize legacy merge tab alias in computeOpsTabFingerprint and fix drifted slices",
      "ops-ui.ts keeps a dead tab === merge branch and fingerprints moved cards on stale tabs",
      60,
      0,
      2,
      true
    );
  }
  const wqPath = join(root, "policy/work-queue.json");
  const boardOntPath = join(root, "packages/agent/src/board-ontology.json");
  if (
    existsSync(wqPath) &&
    existsSync(boardOntPath) &&
    readFileSync(wqPath, "utf8").includes("work/board_post") &&
    readFileSync(boardOntPath, "utf8").includes("board/message")
  ) {
    pushOpp(
      "db-unify-dual-board-schemas",
      "unified_db_schema",
      "schema_unification",
      "Unify legacy work/board_post feed into canonical board/message ontology",
      "Both work/board_post (policy/work-queue.json) and board/message (board-ontology.json) store parallel agent messages",
      120,
      1,
      5,
      false
    );
  }
  const pkgFiles = collectCodeFilesRecursive(join(root, "packages"), ".ts");
  let oversizedCount = 0;
  let worstFile = "";
  let worstLines = 0;
  for (const pf of pkgFiles) {
    const lineCnt = readFileSync(pf, "utf8").split("\n").length;
    if (lineCnt > 920) {
      oversizedCount += 1;
      if (lineCnt > worstLines) {
        worstLines = lineCnt;
        worstFile = pf.slice(root.length + 1);
      }
    }
  }
  if (oversizedCount > 0) {
    pushOpp(
      "compiler-fold-oversized-modules",
      "compiler_specs",
      "clone_boilerplate_folding",
      `Fold and split ${oversizedCount} oversized source modules (>920 LOC)`,
      `Largest: ${worstFile} (${worstLines} lines)`,
      oversizedCount * 15,
      0,
      3,
      true
    );
  }
  const surfAudit = auditCommandSurface(root);
  if (!surfAudit.clean) {
    pushOpp(
      "cli-command-surface-parsimony",
      "cli_mcp",
      "dead_surface_removal",
      `Eliminate ${surfAudit.unjustifiedTotalCount} unjustified scripts/commands and ${surfAudit.defectCount} command surface defect(s)`,
      `Surface Parsimony=${surfAudit.parsimonyPct}% (root ${surfAudit.rootScriptsActual}/${surfAudit.rootScriptsExplicitlyNeeded}, ws ${surfAudit.workspaceScriptsActual}/${surfAudit.workspaceScriptsExplicitlyNeeded}, cli ${surfAudit.cliCommandsActual}/${surfAudit.cliCommandsExplicitlyNeeded})`,
      surfAudit.unjustifiedTotalCount * 15 + surfAudit.defectCount * 20,
      0,
      2,
      true
    );
  }
  opps.sort((a, b) =>
    b.roi === a.roi ? a.id.localeCompare(b.id) : b.roi - a.roi
  );
  return opps;
};

/** Measures whole-repo compressed AST MDL (KB), cognitive branching units, dead surface count, UI multi-homing count, and schema overlap count across all packages, specs, and Mission Control. */
export const measureWholeRepoComplexity = (
  repoRoot: string,
  opportunities: readonly ConsolidationOpportunity[]
): WholeRepoComplexityVector => {
  const root = resolve(repoRoot);
  const tsFiles = collectCodeFilesRecursive(join(root, "packages"), ".ts");
  const specFiles = collectCodeFilesRecursive(
    join(root, "specs"),
    ".lion.json"
  );
  const appPath = join(root, "packages/metrics/ops/app.lion.json");
  let rawBytes = 0;
  let compressedBytes = 0;
  let rawBranches = 0;
  for (const fp of tsFiles.concat(specFiles)) {
    const buf = readFileSync(fp);
    rawBytes += buf.length;
    compressedBytes += gzipSync(buf, { level: 1 }).length;
    const txt = buf.toString("utf8");
    const m = txt.match(BRANCH_TOKEN_RE);
    if (m !== null) {
      rawBranches += m.length;
    }
  }
  let opsAppBytes = 0;
  let opsCardCount = 0;
  let opsTableCount = 0;
  if (existsSync(appPath)) {
    const appBuf = Buffer.from(
      readOpsAppSourceBundle(root).combinedText,
      "utf8"
    );
    const appTxt = appBuf.toString("utf8");
    opsAppBytes = appBuf.length;
    rawBytes += opsAppBytes;
    compressedBytes += gzipSync(appBuf, { level: 1 }).length;
    opsCardCount = countOccurrences(appTxt, '"ui/card"');
    opsTableCount =
      countOccurrences(appTxt, '"ui/table"') +
      countOccurrences(appTxt, '"paginate_table"');
  }
  let deadCount = 0;
  let uiDupCount = 0;
  let schemaCount = 0;
  for (const opp of opportunities) {
    if (opp.witnessed) {
      continue;
    }
    if (opp.operator === "dead_surface_removal") {
      deadCount += 1;
    }
    if (opp.operator === "ui_single_home_collapse") {
      uiDupCount += 1;
    }
    if (opp.operator === "schema_unification") {
      schemaCount += 1;
    }
  }
  const compressedAstKb = Math.max(1, Math.round(compressedBytes / 1024));
  const cognitiveUnits = Math.round(rawBranches / 25);
  const normalizedComplexityUnits = computeComplexityVectorScore(
    compressedAstKb,
    cognitiveUnits,
    deadCount,
    uiDupCount,
    schemaCount
  );
  return {
    cognitiveUnits,
    compressedAstKb,
    deadSurfaceCount: deadCount,
    normalizedComplexityUnits,
    opsAppBytes,
    opsCardCount,
    opsTableCount,
    rawBytes,
    schemaOverlapCount: schemaCount,
    totalFiles:
      tsFiles.length + specFiles.length + (existsSync(appPath) ? 1 : 0),
    uiDuplicationCount: uiDupCount,
  };
};

/** Produces the live whole-repo OpsConsolidationSummary: Power Density P(R)/C(R), Zero-Loss Integrity, Complexity Vector, 6x5 MAP-Elites Consolidation Frontier, and ROI-ranked opportunities. */
export const summarizeConsolidationState = (
  repoRoot: string
): OpsConsolidationSummary => {
  const caps = evaluateCapabilityManifest(repoRoot);
  const opportunities = mineConsolidationOpportunities(
    repoRoot,
    caps.witnessedDistinctIds
  );
  const vec = measureWholeRepoComplexity(repoRoot, opportunities);
  const frontier = [] as ConsolidationFrontierCell[];
  let cleanCells = 0;
  for (const layer of CONSOLIDATION_LAYERS) {
    for (const op of CONSOLIDATION_OPERATORS) {
      let cnt = 0;
      for (const o of opportunities) {
        if (!o.witnessed && o.layer === layer && o.operator === op) {
          cnt += 1;
        }
      }
      const clean = cnt === 0;
      if (clean) {
        cleanCells += 1;
      }
      frontier.push({ clean, layer, operator: op, opportunities: cnt });
    }
  }
  const surfaceParsimony = auditCommandSurface(repoRoot);
  const activeOpportunities = opportunities.filter((o) => !o.witnessed);
  const totalCapUnits = caps.verifiedCapabilities + caps.corpusTaskCount;
  const powerDensityScore = caps.zeroLossHolds
    ? computePowerDensityScore(totalCapUnits, vec.normalizedComplexityUnits)
    : 0;
  return {
    activeOpportunityCount: activeOpportunities.length,
    cleanFrontierCells: cleanCells,
    complexityVector: vec,
    corpusTaskCount: caps.corpusTaskCount,
    frontier,
    frontierCoveragePct: computeSupervisionProgress(
      cleanCells,
      CONSOLIDATION_FRONTIER_CELLS
    ),
    opportunities,
    powerDensityScore,
    surfaceParsimony,
    totalFrontierCells: CONSOLIDATION_FRONTIER_CELLS,
    totalManifestCapabilities: caps.totalCapabilities,
    verifiedCapabilities: caps.verifiedCapabilities,
    zeroLossHolds: caps.zeroLossHolds,
    zeroLossIntegrityPct: caps.zeroLossIntegrityPct,
  };
};

/** TTL-cached wrapper over summarizeConsolidationState so Mission Control's 2.5s poll loop stays sub-millisecond while refreshing live Power Density every ttlMs. */
export const summarizeConsolidationStateCached = (
  repoRoot: string,
  ttlMs = 30_000
): OpsConsolidationSummary => {
  const root = resolve(repoRoot);
  const nowMs = Date.now();
  const hit = CONSOLIDATION_SUMMARY_CACHE.get(root);
  if (hit !== undefined && nowMs - hit.atMs < ttlMs) {
    return hit.summary;
  }
  const fresh = summarizeConsolidationState(root);
  CONSOLIDATION_SUMMARY_CACHE.set(root, { atMs: nowMs, summary: fresh });
  return fresh;
};

/** Evaluates a before/after consolidation candidate strictly through the formally verified Pareto zero-loss oracle and shrink-only ratchet gate. */
export const verifyConsolidationCandidate = (
  before: OpsConsolidationSummary,
  after: OpsConsolidationSummary,
  gates: ConsolidationGateSignals,
  targetBefore: number,
  targetAfter: number
): ConsolidationVerifyReport => {
  const capBefore = before.verifiedCapabilities + before.corpusTaskCount;
  const capAfter = after.verifiedCapabilities + after.corpusTaskCount;
  const beforeTotal = before.complexityVector.normalizedComplexityUnits;
  const afterTotal = after.complexityVector.normalizedComplexityUnits;
  const zeroLoss =
    after.zeroLossHolds &&
    isZeroLossRefinement(
      capBefore,
      capAfter,
      gates.failedChecks,
      gates.mutKilledBefore,
      gates.mutKilledAfter,
      gates.proofFailures
    );
  const effectiveFailed = after.zeroLossHolds
    ? gates.failedChecks
    : gates.failedChecks + 1;
  const outcome = classifyConsolidationOutcome(
    beforeTotal,
    afterTotal,
    targetBefore,
    targetAfter,
    capBefore,
    capAfter,
    effectiveFailed,
    gates.mutKilledBefore,
    gates.mutKilledAfter,
    gates.proofFailures,
    gates.worstOtherLayerDelta
  );
  const isKeep =
    outcome === "keep_and_ratchet" &&
    isParetoSimplification(
      beforeTotal,
      afterTotal,
      targetBefore,
      targetAfter,
      capBefore,
      capAfter,
      effectiveFailed,
      gates.mutKilledBefore,
      gates.mutKilledAfter,
      gates.proofFailures,
      gates.worstOtherLayerDelta
    );
  const tighten = shouldAutoTightenRatchet(isKeep, beforeTotal, afterTotal);
  const deltaC = afterTotal - beforeTotal;
  const deltaP = capAfter - capBefore;
  const details = `outcome=${outcome} | PowerDensity ${before.powerDensityScore} -> ${after.powerDensityScore} | deltaC=${deltaC} | deltaP=${deltaP} | zeroLoss=${zeroLoss}`;
  return {
    afterPowerDensity: after.powerDensityScore,
    beforePowerDensity: before.powerDensityScore,
    deltaCapabilities: deltaP,
    deltaComplexity: deltaC,
    details,
    outcome,
    shouldTightenRatchet: tighten,
    zeroLossHolds: zeroLoss,
  };
};

/** Builds the deterministic consolidate-<slug>[-r<N>] task ID for a mined consolidation opportunity. */
export const buildConsolidationTaskId = (
  opportunityId: string,
  doneCount = 0
): string => {
  const slug = normalizeBranchSlug(opportunityId).slice(0, 36);
  const base = `consolidate-${slug.length > 0 ? slug : "repo"}`;
  if (doneCount <= 0) {
    return base;
  }
  return `${base}-r${doneCount + 1}`;
};

/** Zero-click Conductor drainer: mines highest-ROI whole-repo consolidation opportunities and auto-enqueues deduplicated, concurrency-capped consolidate-* tasks into work/task traced to power-density-100 with explicit before-complexity and zero-loss capability floor. */
export const drainConsolidationOpportunitiesOnSession = async (
  session: LionRuntimeSession,
  repoRoot: string,
  maxPerTick = 1,
  nowMs: number = Date.now(),
  force = false
): Promise<ConsolidationDrainResult> => {
  const root = resolve(repoRoot);
  const lastMs = CONSOLIDATION_LAST_DRAIN_BY_ROOT.get(root) ?? 0;
  const cooldownElapsed = force || nowMs - lastMs >= CONSOLIDATION_COOLDOWN_MS;
  const summary = summarizeConsolidationState(root);
  const enqueuedTaskIds = [] as string[];
  let deduplicated = 0;
  let skippedWitnessed = 0;
  let skippedLowRoi = 0;
  let skippedCapped = 0;
  if (summary.opportunities.length === 0) {
    return {
      deduplicated: 0,
      enqueuedTaskIds,
      skippedCapped: 0,
      skippedLowRoi: 0,
      skippedWitnessed: 0,
    };
  }
  const allTasks = await queryRows(session, [
    "query",
    ["work/task", "?id", "?_t", "?_m", "?status", "?at"],
  ]);
  const activeByBase = new Set<string>();
  const doneCountByBase = new Map<string, number>();
  let activeConsolidationCount = 0;
  for (const row of allTasks) {
    const rid = String(row["id"] ?? "");
    if (!rid.startsWith("consolidate-")) {
      continue;
    }
    const rIdx = rid.lastIndexOf("-r");
    const base =
      rIdx > 12 && REV_SUFFIX_RE.test(rid.slice(rIdx + 2))
        ? rid.slice(0, rIdx)
        : rid;
    const st = String(row["status"] ?? "");
    if (st === "done") {
      doneCountByBase.set(base, (doneCountByBase.get(base) ?? 0) + 1);
    } else {
      activeByBase.add(base);
      activeConsolidationCount += 1;
    }
  }
  for (const opp of summary.opportunities) {
    if (enqueuedTaskIds.length >= maxPerTick) {
      break;
    }
    const baseId = buildConsolidationTaskId(opp.id, 0);
    const hasActive = activeByBase.has(baseId);
    if (opp.witnessed) {
      skippedWitnessed += 1;
      continue;
    }
    if (hasActive) {
      deduplicated += 1;
      continue;
    }
    if (opp.roi < MIN_CONSOLIDATION_ROI) {
      skippedLowRoi += 1;
      continue;
    }
    if (
      !shouldQueueConsolidationOpportunity(
        opp.roi,
        MIN_CONSOLIDATION_ROI,
        hasActive,
        opp.witnessed,
        cooldownElapsed,
        activeConsolidationCount,
        MAX_ACTIVE_CONSOLIDATION_TASKS,
        false
      )
    ) {
      skippedCapped += 1;
      continue;
    }
    const doneCnt = doneCountByBase.get(baseId) ?? 0;
    const taskId = buildConsolidationTaskId(opp.id, doneCnt);
    const title = `[consolidation] ${opp.title} (layer=${opp.layer}, op=${opp.operator}, ROI=${opp.roi}, C_before=${summary.complexityVector.normalizedComplexityUnits}, P_floor=${summary.verifiedCapabilities}/${summary.totalManifestCapabilities})`;
    await enqueueWorkTask(session, {
      createdAtMs: nowMs,
      id: taskId,
      magnitude: "M",
      provenance: {
        enqueuedBy: "ops-consolidator",
        goalId: "power-density-100",
        originKind: "metric_hill_climb",
        originRef: opp.id,
        rationale: `Zero-loss consolidation: ${opp.evidence} (predicted deltaC=-${opp.predictedDeltaC}, blastRadius=${opp.blastRadiusFiles} files)`,
      },
      title,
    });
    enqueuedTaskIds.push(taskId);
    activeByBase.add(baseId);
    activeConsolidationCount += 1;
    CONSOLIDATION_LAST_DRAIN_BY_ROOT.set(root, nowMs);
  }
  return {
    deduplicated,
    enqueuedTaskIds,
    skippedCapped,
    skippedLowRoi,
    skippedWitnessed,
  };
};

/** Formats an OpsConsolidationSummary into a concise CLI report showing Power Density, Zero-Loss Integrity, Complexity Vector, 6x5 Frontier, and ranked opportunities. */
export const formatConsolidationReport = (
  summary: OpsConsolidationSummary
): string => {
  const v = summary.complexityVector;
  const lines = [] as string[];
  lines.push(
    `Lion Continuous Zero-Loss Consolidator — Power Density: ${summary.powerDensityScore}% | Zero-Loss Integrity: ${summary.zeroLossIntegrityPct}% (manifest ${summary.verifiedCapabilities}/${summary.totalManifestCapabilities} + ${summary.corpusTaskCount} corpus tasks)`
  );
  lines.push(
    `Complexity Vector C(R)=${v.normalizedComplexityUnits} | MDL=${v.compressedAstKb} KB gzip | Cognitive=${v.cognitiveUnits} | Dead=${v.deadSurfaceCount} | UI-Dup=${v.uiDuplicationCount} | Schema-Overlap=${v.schemaOverlapCount} | app.lion.json=${Math.round(v.opsAppBytes / 1024)} KB (${v.opsCardCount} cards, ${v.opsTableCount} tables)`
  );
  lines.push(
    `6x5 Consolidation Frontier: ${summary.cleanFrontierCells}/${summary.totalFrontierCells} clean cells (${summary.frontierCoveragePct}%) | Active Opportunities: ${summary.activeOpportunityCount}`
  );
  for (const opp of summary.opportunities) {
    lines.push(
      `  [${opp.witnessed ? "WITNESSED" : `ROI=${opp.roi}`}] ${opp.id} (${opp.layer} / ${opp.operator}) — ${opp.title}`
    );
  }
  return lines.join("\n");
};
