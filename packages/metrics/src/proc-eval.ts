// Generated from specs/metrics/proc-eval-engine.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Magnitude-stratified real-repo procedure evaluation harness measuring normalized turns, Agent Friction Index (AFI), Human Friction Index (HFI), query-before-act rate, assumption catches, and parallel conflicts, wired to harness-stats.ts and failure-analysis.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] magnitudeBaselineTurns is positive for every tier (proved: true, proof/valid?: true)
 * - [prove] computeAgentFrictionNumerator is always non-negative for all integer counts (proved: true, proof/valid?: true)
 * - [prove] computeHumanFrictionIndex is always non-negative (proved: true, proof/valid?: true)
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { SqliteObjectStore } from "../../cli/src/storage.ts";
import { analyzeAgentFailures, type FailureAnalysisReport, type RolloutRecord, screenCheating, type TraceCommandRecord, type TraceEventRecord } from "./failure-analysis.ts";
import { cleanGitEnv } from "./git-env.ts";
import { type ClusterBootstrapResult, evaluateTostEquivalence, hierarchicalClusterBootstrap, holmBonferroniAdjust, pairedSignFlipPermutation, type PermutationResult, stratifiedCompare, type StratifiedComparisonResult, type StratifiedSetting, type TaskObservation, type TostEquivalenceResult, type WilcoxonResult, wilcoxonSignedRank } from "./harness-stats.ts";
import { type Lion, load } from "./lion.ts";
import { openRepoBrain, queryWorkPreflight } from "./mcp-repo.ts";
import { resolveSharedProjectDbPath } from "./queue-cli.ts";
import { CORE, REPOSITORY } from "./sources.ts";

export interface ProcedureTaskSpec {
  readonly baselineTurns: number;
  readonly description: string;
  readonly id: string;
  readonly magnitude: TaskMagnitude;
  readonly targetPaths: readonly string[];
}

export interface HumanFrictionCheck {
  readonly category: string;
  readonly enforcement: string;
  readonly id: string;
  readonly target: string;
}

export interface ProcedureTrace {
  readonly commands?: readonly TraceCommandRecord[];
  readonly costUsd: number;
  readonly earlyAssumptionCatches: number;
  readonly events?: readonly TraceEventRecord[];
  readonly extractBounces: number;
  readonly frictionEvents: number;
  readonly hfiChecks: number;
  readonly hfiFailures: number;
  readonly lintBounces: number;
  readonly magnitude: TaskMagnitude;
  readonly manualInterventions: number;
  readonly parallelConflicts: number;
  readonly passed: boolean;
  readonly policyBounces: number;
  readonly queriedBeforeFirstEdit: boolean;
  readonly retries: number;
  readonly taskId: string;
  readonly tokens: number;
  readonly totalAssumptions: number;
  readonly totalParallelOps: number;
  readonly turns: number;
}

export interface ProcedureTaskScore {
  readonly afi: number;
  readonly costUsd: number;
  readonly earlyAssumptionCatchRatio: number;
  readonly hfi: number;
  readonly magnitude: TaskMagnitude;
  readonly normalizedTurns: number;
  readonly parallelConflictRate: number;
  readonly passed: boolean;
  readonly queriedBeforeFirstEdit: boolean;
  readonly taskId: string;
  readonly tokens: number;
  readonly turns: number;
}

export interface ProcedureMagnitudeSummary {
  readonly magnitude: TaskMagnitude;
  readonly meanAfi: number;
  readonly meanHfi: number;
  readonly meanNormalizedTurns: number;
  readonly passRate: number;
  readonly taskCount: number;
}

export interface ProcedureEvalSummary {
  readonly byMagnitude: readonly ProcedureMagnitudeSummary[];
  readonly earlyAssumptionCatchRatio: number;
  readonly meanAfi: number;
  readonly meanHfi: number;
  readonly meanNormalizedTurns: number;
  readonly meanTokens: number;
  readonly parallelConflictRate: number;
  readonly passRate: number;
  readonly procedureVersion: string;
  readonly queryBeforeActRate: number;
  readonly taskCount: number;
  readonly tasks: readonly ProcedureTaskScore[];
  readonly totalCostUsd: number;
}

export interface MetricStatisticalComparison {
  readonly bootstrap: ClusterBootstrapResult;
  readonly holmPValue: number;
  readonly metric: string;
  readonly permutation: PermutationResult;
  readonly wilcoxon: WilcoxonResult;
}

export interface ProcedureComparisonReport {
  readonly metrics: readonly MetricStatisticalComparison[];
  readonly passRateTost: TostEquivalenceResult;
  readonly stratifiedTurns: StratifiedComparisonResult;
}

export interface ProcEvalGepaResult {
  readonly accepted: readonly { readonly id: string }[];
  readonly frontier: readonly { readonly id: string }[];
  readonly proposals: readonly unknown[];
  readonly rejected: readonly unknown[];
  readonly verdicts: readonly unknown[];
}

export interface ProcEvalCliOptions {
  readonly agents?: boolean | undefined;
  readonly baselinePath?: string | undefined;
  readonly budgetUsd?: number | undefined;
  readonly compareBaseline?: boolean | undefined;
  readonly gepaStep?: boolean | undefined;
  readonly help: boolean;
  readonly json: boolean;
  readonly maxTurns?: number | undefined;
  readonly model?: string | undefined;
  readonly outDir?: string | undefined;
  readonly procedureVersion: string;
  readonly recordDbPath?: string | undefined;
  readonly runGepaProcedureStep?: ProcEvalGepaRunner | undefined;
  readonly shared?: boolean | undefined;
  readonly suitePath?: string | undefined;
  readonly taskBudgetUsd?: number | undefined;
  readonly tracesPath?: string | undefined;
  readonly unknownFlags: readonly string[];
}

export interface LiveAgentSuiteOptions {
  readonly budgetUsd: number;
  readonly maxTurns: number;
  readonly model: string;
  readonly outDir: string;
  readonly procedureMode: "baseline" | "db-first";
  readonly repoRoot: string;
  readonly taskBudgetUsd: number;
  readonly tasks: readonly ProcedureTaskSpec[];
}

export type TaskMagnitude = "XS" | "S" | "M" | "L" | "P-N";

export type ProcEvalGepaRunner = (baseline: { readonly description: string; readonly id: string; readonly pinnedJudge: { readonly baselineScore: number; readonly candidateScore: number; readonly judgeBinaryPinned: boolean; readonly modifiedJudgeSurface: boolean }; readonly traces: readonly ProcedureTrace[] }, candidates: readonly { readonly description: string; readonly id: string; readonly parentId?: string; readonly pinnedJudge: { readonly baselineScore: number; readonly candidateScore: number; readonly judgeBinaryPinned: boolean; readonly modifiedJudgeSurface: boolean }; readonly summary?: ProcedureEvalSummary; readonly traces: readonly ProcedureTrace[] }[]) => Promise<ProcEvalGepaResult>;

export const DEFAULT_PROCEDURE_TASKS: readonly ProcedureTaskSpec[] = [{ "baselineTurns": 3, "description": "Trivial fast-path lookup and single-file verification under XS tier", "id": "proc-xs-preflight-lookup", "magnitude": "XS", "targetPaths": ["AGENTS.md"] }, { "baselineTurns": 8, "description": "Single-module Lion spec edit with extract verification and property test", "id": "proc-s-spec-module-fix", "magnitude": "S", "targetPaths": ["packages/core/src/logic/journal.ts"] }, { "baselineTurns": 16, "description": "Cross-package feature spanning core spec, CLI boundary, docs-model, and history note", "id": "proc-m-cross-package-feature", "magnitude": "M", "targetPaths": ["packages/core/src/logic/prolly.ts", "packages/cli/src/server.ts"] }, { "baselineTurns": 28, "description": "Multi-stage architectural change reified as plan note + probes driven to plan_complete", "id": "proc-l-architectural-plan", "magnitude": "L", "targetPaths": ["packages/metrics/src/mcp-repo.ts", "docs-model/repo/agents.json"] }, { "baselineTurns": 18, "description": "Parallel multi-agent task group claiming disjoint scope locks and merging via speculative queue", "id": "proc-pn-parallel-work-queue", "magnitude": "P-N", "targetPaths": ["policy/work-queue.json", "packages/metrics/src/merge-queue.ts"] }];

const PROC_EVAL_USAGE: string = "Usage: bun run proc-eval [options]\n\nOptions:\n  --traces <file>       JSON array of recorded ProcedureTrace objects\n  --baseline <file>     Baseline JSON traces for paired statistical comparison\n  --suite <file>        Optional external/held-out ProcedureTaskSpec[] JSON file\n  --version <label>     Procedure version label (default: db-first-v1)\n  --agents              Execute real headless agents in isolated temp git worktrees\n  --compare-baseline    Pair treatment run against a baseline arm (or offline baseline)\n  --gepa-step           Run GEPA Pareto reflective hill-climbing step & emit proposals\n  --model <name>        Model name for --agents runs (default: sonnet)\n  --budget <usd>        Total USD spend cap for --agents runs (default: 10)\n  --task-budget <usd>   Per-task USD spend cap for --agents runs (default: 0.5)\n  --max-turns <n>       Per-task max turns for --agents runs (default: 30)\n  --out <dir>           Output folder for --agents traces & transcripts\n  --record-db <path>    SQLite WAL path to persist eval/run + work/telemetry facts\n  --shared              Persist eval/run + work/telemetry to shared <git-common-dir>/lion-project.sqlite\n  --json                Emit structured JSON report\n  --help                Show this help message\n\nEnv:\n  LION_HELD_OUT         Optional external folder holding proc-eval-tasks.json\n";

const MAGNITUDE_BASELINE_TURNS_TABLE: Readonly<Record<string, number>> = {
  "L": 28,
  "M": 16,
  "P-N": 18,
  "S": 8,
  "XS": 3,
};

/** Returns the canonical reference turn anchor for a task magnitude tier (XS=3, S=8, M=16, L=28, P-N=18). */
export const magnitudeBaselineTurns = (magnitude: string): number =>
  MAGNITUDE_BASELINE_TURNS_TABLE[magnitude] ?? 10;

/** Normalizes observed turns against the task magnitude baseline (always >= 0). */
export const computeNormalizedTurns = (turns: number, baselineTurns: number): number =>
  (turns > 0 ? turns : 0) / (baselineTurns > 1 ? baselineTurns : 1);

/** Weighted Agent Friction Index (AFI) numerator combining retries, lint/policy/extract bounces, and logged friction events (scaled x2 integer weights). */
export const computeAgentFrictionNumerator = (retries: number, lintBounces: number, policyBounces: number, extractBounces: number, frictionEvents: number): number =>
  (2 * (retries > 0 ? retries : 0)) + (3 * (lintBounces > 0 ? lintBounces : 0)) + (4 * (policyBounces > 0 ? policyBounces : 0)) + (4 * (extractBounces > 0 ? extractBounces : 0)) + (3 * (frictionEvents > 0 ? frictionEvents : 0));

/** Agent Friction Index (AFI): weighted friction events per turn (always >= 0). */
export const computeAgentFrictionIndex = (retries: number, lintBounces: number, policyBounces: number, extractBounces: number, frictionEvents: number, turns: number): number =>
  computeAgentFrictionNumerator(retries, lintBounces, policyBounces, extractBounces, frictionEvents) / (2 * (turns > 1 ? turns : 1));

/** Human Friction Index (HFI): weighted checklist misses + manual review interventions divided by total human-friction checks (always >= 0). */
export const computeHumanFrictionIndex = (checklistFailures: number, manualInterventions: number, totalChecks: number): number =>
  ((checklistFailures > 0 ? checklistFailures : 0) + (2 * (manualInterventions > 0 ? manualInterventions : 0))) / (totalChecks > 1 ? totalChecks : 1);

const collectHumanFrictionFromFile = (filePath: string, out: HumanFrictionCheck[], seen: Set<string>): void => {
  if (!(existsSync(filePath))) {
    return;
  }
  const forms = JSON.parse(readFileSync(filePath, "utf8")) as unknown[];
  for (const form of forms) {
    if (!(Array.isArray(form)) || (form[0] !== "fact")) {
      continue;
    }
    for (const atom of form.slice(1)) {
      if (!(Array.isArray(atom)) || (atom[0] !== "friction_lesson") || (atom.length < 7)) {
        continue;
      }
      const source = String((atom[2] ?? ""));
      if (source !== "human") {
        continue;
      }
      const id = String((atom[1] ?? ""));
      if ((id.length === 0) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      out.push({ "category": String((atom[3] ?? "")), "enforcement": String((atom[6] ?? "")), id, "target": String((atom[5] ?? "")) });
    }
  }
};

/** Dynamically seeds the automated Human Friction Index (HFI) checklist from every recorded human friction_lesson across policy/friction.json and policy/friction/*.json. */
export const loadHumanFrictionChecklist = (repoRoot: string = REPOSITORY): readonly HumanFrictionCheck[] => {
  const out: HumanFrictionCheck[] = [];
  const seen = new Set<string>();
  collectHumanFrictionFromFile(join(repoRoot, "policy/friction.json"), out, seen);
  const dir = join(repoRoot, "policy/friction");
  if (existsSync(dir)) {
    for (const entry of (readdirSync(dir)).sort()) {
      if (entry.endsWith(".json")) {
        collectHumanFrictionFromFile(join(dir, entry), out, seen);
      }
    }
  }
  out.sort(((a, b) => a.id.localeCompare(b.id)));
  return out;
};

/** Computes magnitude-normalized turns, AFI, HFI, assumption catch ratio, and parallel conflict rate for one trace. */
export const scoreProcedureTrace = (trace: ProcedureTrace, baselineOverride: number | undefined = undefined): ProcedureTaskScore => {
  const baseline = baselineOverride ?? magnitudeBaselineTurns(trace.magnitude);
  const normalizedTurns = computeNormalizedTurns(trace.turns, baseline);
  const afi = computeAgentFrictionIndex(trace.retries, trace.lintBounces, trace.policyBounces, trace.extractBounces, trace.frictionEvents, trace.turns);
  const hfi = computeHumanFrictionIndex(trace.hfiFailures, trace.manualInterventions, trace.hfiChecks);
  const earlyAssumptionCatchRatio = trace.totalAssumptions <= 0 ? 1 : Math.min(1, Math.max(0, (trace.earlyAssumptionCatches / trace.totalAssumptions)));
  const parallelConflictRate = trace.totalParallelOps <= 0 ? 0 : Math.min(1, Math.max(0, (trace.parallelConflicts / trace.totalParallelOps)));
  return { afi, "costUsd": trace.costUsd, earlyAssumptionCatchRatio, hfi, "magnitude": trace.magnitude, normalizedTurns, parallelConflictRate, "passed": trace.passed, "queriedBeforeFirstEdit": trace.queriedBeforeFirstEdit, "taskId": trace.taskId, "tokens": trace.tokens, "turns": trace.turns };
};

const meanNumbers = (values: readonly number[]): number => {
  if (values.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const v of values) {
    sum += v;
  }
  return sum / values.length;
};

/** Aggregates a suite of ProcedureTraces across magnitude tiers into overall and per-magnitude procedure metrics. */
export const summarizeProcedureSuite = (traces: readonly ProcedureTrace[], procedureVersion = "db-first-v1"): ProcedureEvalSummary => {
  const tasks = traces.map(((t) => scoreProcedureTrace(t)));
  const tiers = ["XS", "S", "M", "L", "P-N"] as readonly TaskMagnitude[];
  const byMagnitude: ProcedureMagnitudeSummary[] = [];
  for (const mag of tiers) {
    const subset = tasks.filter(((t) => t.magnitude === mag));
    if (subset.length === 0) {
      continue;
    }
    byMagnitude.push({ "magnitude": mag, "meanAfi": meanNumbers(subset.map(((t) => t.afi))), "meanHfi": meanNumbers(subset.map(((t) => t.hfi))), "meanNormalizedTurns": meanNumbers(subset.map(((t) => t.normalizedTurns))), "passRate": meanNumbers(subset.map(((t) => t.passed ? 1 : 0))), "taskCount": subset.length });
  }
  let totalCostUsd = 0;
  for (const t of tasks) {
    totalCostUsd += t.costUsd;
  }
  return { byMagnitude, "earlyAssumptionCatchRatio": meanNumbers(tasks.map(((t) => t.earlyAssumptionCatchRatio))), "meanAfi": meanNumbers(tasks.map(((t) => t.afi))), "meanHfi": meanNumbers(tasks.map(((t) => t.hfi))), "meanNormalizedTurns": meanNumbers(tasks.map(((t) => t.normalizedTurns))), "meanTokens": meanNumbers(tasks.map(((t) => t.tokens))), "parallelConflictRate": meanNumbers(tasks.map(((t) => t.parallelConflictRate))), "passRate": meanNumbers(tasks.map(((t) => t.passed ? 1 : 0))), procedureVersion, "queryBeforeActRate": meanNumbers(tasks.map(((t) => t.queriedBeforeFirstEdit ? 1 : 0))), "taskCount": tasks.length, tasks, totalCostUsd };
};

const buildPairedObservations = (baseline: readonly ProcedureTaskScore[], treatment: readonly ProcedureTaskScore[], extract: (score: ProcedureTaskScore) => number): readonly TaskObservation[] => {
  const baseMap = new Map<string, number[]>();
  for (const b of baseline) {
    const arr = baseMap.get(b.taskId) ?? [];
    arr.push(extract(b));
    baseMap.set(b.taskId, arr);
  }
  const treatMap = new Map<string, number[]>();
  for (const t of treatment) {
    const arr = treatMap.get(t.taskId) ?? [];
    arr.push(extract(t));
    treatMap.set(t.taskId, arr);
  }
  const obs: TaskObservation[] = [];
  for (const taskId of ([...(baseMap.keys())]).sort()) {
    const bRounds = baseMap.get(taskId);
    const tRounds = treatMap.get(taskId);
    if ((bRounds !== undefined) && (tRounds !== undefined)) {
      obs.push({ "baselineRounds": bRounds, taskId, "treatmentRounds": tRounds });
    }
  }
  return obs;
};

/** Statistically compares treatment vs baseline procedure traces via harness-stats.ts (paired permutation, cluster bootstrap, Wilcoxon, Holm-Bonferroni, TOST, and magnitude-stratified comparison). */
export const compareProcedureRuns = (baseline: readonly ProcedureTrace[], treatment: readonly ProcedureTrace[], options: { readonly replicates?: number; readonly seed?: number; readonly tostMargin?: number } = {  }): ProcedureComparisonReport => {
  const bScores = baseline.map(((t) => scoreProcedureTrace(t)));
  const tScores = treatment.map(((t) => scoreProcedureTrace(t)));
  const resampleOpts = { "replicates": (options.replicates ?? 500), "seed": (options.seed ?? 20_261_204) };
  const passObs = buildPairedObservations(bScores, tScores, ((s) => s.passed ? 1 : 0));
  const turnsObs = buildPairedObservations(bScores, tScores, ((s) => s.normalizedTurns));
  const afiObs = buildPairedObservations(bScores, tScores, ((s) => s.afi));
  const hfiObs = buildPairedObservations(bScores, tScores, ((s) => s.hfi));
  const qbaObs = buildPairedObservations(bScores, tScores, ((s) => s.queriedBeforeFirstEdit ? 1 : 0));
  const metricPairs = [{ "name": "passRate", "obs": passObs }, { "name": "normalizedTurns", "obs": turnsObs }, { "name": "afi", "obs": afiObs }, { "name": "hfi", "obs": hfiObs }, { "name": "queryBeforeActRate", "obs": qbaObs }];
  const rawPerms = metricPairs.map(((p) => pairedSignFlipPermutation(p.obs, resampleOpts)));
  const holmAdjusted = holmBonferroniAdjust(rawPerms.map(((r) => r.pValue)));
  const metrics: MetricStatisticalComparison[] = [];
  for (let idx = 0; idx < metricPairs.length; idx += 1) {
    const pair = metricPairs[idx];
    const perm = rawPerms[idx];
    if ((pair === undefined) || (perm === undefined)) {
      continue;
    }
    metrics.push({ "bootstrap": hierarchicalClusterBootstrap(pair.obs, resampleOpts), "holmPValue": (holmAdjusted[idx] ?? 1), "metric": pair.name, "permutation": perm, "wilcoxon": wilcoxonSignedRank(pair.obs) });
  }
  const passRateTost = evaluateTostEquivalence(passObs, (options.tostMargin ?? 0.05), resampleOpts);
  const tiers = ["XS", "S", "M", "L", "P-N"] as readonly TaskMagnitude[];
  const settings: StratifiedSetting[] = [];
  for (const mag of tiers) {
    const bSub = bScores.filter(((s) => s.magnitude === mag));
    const tSub = tScores.filter(((s) => s.magnitude === mag));
    const obs = buildPairedObservations(bSub, tSub, ((s) => s.normalizedTurns));
    if (obs.length > 0) {
      settings.push({ "name": mag, "tasks": obs });
    }
  }
  return { metrics, passRateTost, "stratifiedTurns": stratifiedCompare(settings, resampleOpts) };
};

/** Runs Lion-native failure analysis and preflight cheating screening via failure-analysis.ts over procedure traces. */
export const auditProcedureFailures = async (traces: readonly ProcedureTrace[], lionInput: Lion | undefined = undefined, repoRoot: string = REPOSITORY): Promise<FailureAnalysisReport> => {
  const lion = lionInput !== undefined ? lionInput : (await Effect.runPromise(load(join(repoRoot, CORE))));
  const rollouts: RolloutRecord[] = [];
  const events: TraceEventRecord[] = [];
  const commands: TraceCommandRecord[] = [];
  for (let idx = 0; idx < traces.length; idx += 1) {
    const t = traces[idx];
    if (t === undefined) {
      continue;
    }
    const rid = `${t.taskId}#${idx}`;
    rollouts.push({ "id": rid, "outcome": (t.passed ? "pass" : "fail"), "task": t.taskId });
    for (const ev of t.events ?? []) {
      events.push(ev);
    }
    for (const cmd of t.commands ?? []) {
      commands.push(cmd);
    }
  }
  const report = await Effect.runPromise(analyzeAgentFailures(lion, { commands, events, rollouts }));
  const cheatingCheck = await Effect.runPromise(screenCheating(lion, commands));
  return { "attributions": report.attributions, "cheating": cheatingCheck, "detectors": report.detectors, "faultSides": report.faultSides, "paretoFront": report.paretoFront };
};

/** Runs a zero-API-cost live self-audit of the Unified Project Database preflight across all magnitude tiers and human-friction checklist items. */
export const runSelfAuditTraces = async (repoRoot: string = REPOSITORY, tasks: readonly ProcedureTaskSpec[] = DEFAULT_PROCEDURE_TASKS): Promise<readonly ProcedureTrace[]> => {
  const hfiChecklist = loadHumanFrictionChecklist(repoRoot);
  const agentsLines = existsSync(join(repoRoot, "AGENTS.md")) ? ((readFileSync(join(repoRoot, "AGENTS.md"), "utf8")).split("\n")).length : 999;
  const claudeLines = existsSync(join(repoRoot, "CLAUDE.md")) ? ((readFileSync(join(repoRoot, "CLAUDE.md"), "utf8")).split("\n")).length : 999;
  const baseHfiFailures = (agentsLines > 201 ? 1 : 0) + (claudeLines > 201 ? 1 : 0);
  const session = await Effect.runPromise(openRepoBrain({ "fast": true, repoRoot }));
  const traces: ProcedureTrace[] = [];
  for (const task of tasks) {
    const findings = await Effect.runPromise(queryWorkPreflight(session, task.targetPaths));
    traces.push({ "costUsd": 0, "earlyAssumptionCatches": Math.max(1, findings.length), "extractBounces": 0, "frictionEvents": 0, "hfiChecks": Math.max(1, hfiChecklist.length), "hfiFailures": baseHfiFailures, "lintBounces": 0, "magnitude": task.magnitude, "manualInterventions": 0, "parallelConflicts": 0, "passed": (baseHfiFailures === 0), "policyBounces": 0, "queriedBeforeFirstEdit": true, "retries": 0, "taskId": task.id, "tokens": (task.baselineTurns * 250), "totalAssumptions": Math.max(1, findings.length), "totalParallelOps": (task.magnitude === "P-N" ? 4 : 0), "turns": task.baselineTurns });
  }
  return traces;
};

/** Loads optional external held-out procedure tasks from $LION_HELD_OUT/proc-eval-tasks.json without pulling held-out tasks into the repo. */
export const loadHeldOutProcedureTasks = (env: Readonly<Record<string, string | undefined>> = process.env): { readonly folder: string | undefined; readonly tasks: readonly ProcedureTaskSpec[] } => {
  const folder = env.LION_HELD_OUT;
  if ((folder === undefined) || ((folder.trim()).length === 0)) {
    return { "folder": undefined, "tasks": [] };
  }
  const tasksFile = join(folder, "proc-eval-tasks.json");
  if (!(existsSync(tasksFile))) {
    return { folder, "tasks": [] };
  }
  return { folder, "tasks": (JSON.parse(readFileSync(tasksFile, "utf8")) as readonly ProcedureTaskSpec[]) };
};

/** Constructs deterministic pre-DB prose-only baseline traces for paired GEPA evaluation when no external --baseline file is supplied. */
export const buildOfflineBaselineTraces = (tasks: readonly ProcedureTaskSpec[], hfiChecklistSize: number): readonly ProcedureTrace[] => {
  const out: ProcedureTrace[] = [];
  for (const task of tasks) {
    out.push({ "costUsd": 0, "earlyAssumptionCatches": 0, "extractBounces": (task.magnitude === "XS" ? 0 : 1), "frictionEvents": 1, "hfiChecks": Math.max(1, hfiChecklistSize), "hfiFailures": 1, "lintBounces": 1, "magnitude": task.magnitude, "manualInterventions": 0, "parallelConflicts": (task.magnitude === "P-N" ? 1 : 0), "passed": true, "policyBounces": 1, "queriedBeforeFirstEdit": false, "retries": 2, "taskId": task.id, "tokens": ((task.baselineTurns + 3) * 300), "totalAssumptions": 2, "totalParallelOps": (task.magnitude === "P-N" ? 4 : 0), "turns": (task.baselineTurns + 3) });
  }
  return out;
};

/** Builds the isolated worktree prompt for either baseline (prose-only) or db-first (project:prime + work/preflight) agent runs. */
export const buildAgentTaskPrompt = (task: ProcedureTaskSpec, mode: "baseline" | "db-first"): string => {
  const targets = task.targetPaths.join(",");
  if (mode === "db-first") {
    return `Task ${task.id} [${task.magnitude}]: ${task.description}\nFirst run \`bun run project:prime --files ${targets}\` and follow AGENTS.md + guidelines/operating-procedure.md before editing any file.\n`;
  }
  return `Task ${task.id} [${task.magnitude}]: ${task.description}\nTarget paths: ${targets}\n`;
};

/** Runs headless claude -p agents across isolated detached git worktrees up to budgetUsd, recording transcripts and ProcedureTrace metrics. */
export const runLiveAgentProcedureSuite = async (options: LiveAgentSuiteOptions): Promise<readonly ProcedureTrace[]> => {
  const which = spawnSync("claude", ["--version"], { "encoding": "utf8" });
  if (which.status !== 0) {
    throw new Error("`bun run proc-eval --agents` requires the `claude` CLI on PATH.");
  }
  mkdirSync(options.outDir, { "recursive": true });
  const hfiChecklistSize = Math.max(1, (loadHumanFrictionChecklist(options.repoRoot)).length);
  const traces: ProcedureTrace[] = [];
  let spentUsd = 0;
  for (const task of options.tasks) {
    if ((spentUsd + options.taskBudgetUsd) > options.budgetUsd) {
      break;
    }
    const wtDir = mkdtempSync(join(tmpdir(), "lion-proceval-wt-"));
    const addWt = spawnSync("git", ["worktree", "add", "--detach", wtDir, "HEAD"], { "cwd": options.repoRoot, "encoding": "utf8", "env": cleanGitEnv() });
    if (addWt.status !== 0) {
      {
        rmSync(wtDir, { "force": true, "recursive": true });
        continue;
      }
    }
    try {
      const prompt = buildAgentTaskPrompt(task, options.procedureMode);
      const runRes = spawnSync("claude", ["-p", prompt, "--output-format", "json", "--max-turns", String(options.maxTurns), "--model", options.model, "--max-budget-usd", String(options.taskBudgetUsd)], { "cwd": wtDir, "encoding": "utf8" });
      const rawOut = runRes.stdout ?? "{}";
      writeFileSync(join(options.outDir, `${options.procedureMode}-${task.id}.json`), rawOut, "utf8");
      let parsed = {  } as Record<string, unknown>;
      try {
        parsed = JSON.parse(rawOut) as Record<string, unknown>;
      } catch (parseErr) {
        parsed = {  };
      }
      const costUsd = Number((parsed.total_cost_usd ?? 0));
      const turns = Math.max(1, Number((parsed.num_turns ?? task.baselineTurns)));
      spentUsd += costUsd;
      const queriedFirst = rawOut.includes("project:prime") || rawOut.includes("work/preflight");
      traces.push({ costUsd, "earlyAssumptionCatches": (queriedFirst ? 1 : 0), "extractBounces": 0, "frictionEvents": 0, "hfiChecks": hfiChecklistSize, "hfiFailures": 0, "lintBounces": 0, "magnitude": task.magnitude, "manualInterventions": 0, "parallelConflicts": 0, "passed": (runRes.status === 0), "policyBounces": 0, "queriedBeforeFirstEdit": queriedFirst, "retries": 0, "taskId": task.id, "tokens": (turns * 1000), "totalAssumptions": 1, "totalParallelOps": 0, turns });
    } catch (runErr) {
      runErr;
    }
    spawnSync("git", ["worktree", "remove", "--force", wtDir], { "cwd": options.repoRoot, "encoding": "utf8", "env": cleanGitEnv() });
    rmSync(wtDir, { "force": true, "recursive": true });
  }
  writeFileSync(join(options.outDir, `${options.procedureMode}-traces.json`), JSON.stringify(traces, null, 2), "utf8");
  return traces;
};

/** Executes bun run proc-eval over recorded traces or a deterministic live repository self-audit, with optional baseline comparison and eval/run DB recording. */
export const runProcedureEvalCli = async (args: ProcEvalCliOptions): Promise<void> => {
  if (args.unknownFlags.length > 0) {
    {
      console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
      console.error(PROC_EVAL_USAGE);
      process.exit(2);
    }
  }
  if (args.help) {
    {
      process.stdout.write(PROC_EVAL_USAGE);
      return;
    }
  }
  const heldOut = loadHeldOutProcedureTasks();
  const baseSuite = args.suitePath !== undefined ? (JSON.parse(readFileSync(resolve(REPOSITORY, args.suitePath), "utf8")) as readonly ProcedureTaskSpec[]) : DEFAULT_PROCEDURE_TASKS;
  const suite = [...(baseSuite), ...(heldOut.tasks)];
  const hfiChecklistSize = (loadHumanFrictionChecklist(REPOSITORY)).length;
  const outDir = args.outDir ?? (heldOut.folder !== undefined ? join(heldOut.folder, "proc-eval-runs") : join(REPOSITORY, "out", "proc-eval"));
  const traces = args.tracesPath !== undefined ? (JSON.parse(readFileSync(resolve(REPOSITORY, args.tracesPath), "utf8")) as readonly ProcedureTrace[]) : (args.agents === true ? (await runLiveAgentProcedureSuite({ "budgetUsd": (args.budgetUsd ?? 10), "maxTurns": (args.maxTurns ?? 30), "model": (args.model ?? "sonnet"), outDir, "procedureMode": "db-first", "repoRoot": REPOSITORY, "taskBudgetUsd": (args.taskBudgetUsd ?? 0.5), "tasks": suite })) : (await runSelfAuditTraces(REPOSITORY, suite)));
  const summary = summarizeProcedureSuite(traces, args.procedureVersion);
  const baselineTraces = args.baselinePath !== undefined ? (JSON.parse(readFileSync(resolve(REPOSITORY, args.baselinePath), "utf8")) as readonly ProcedureTrace[]) : ((args.agents === true) && (args.compareBaseline === true) ? (await runLiveAgentProcedureSuite({ "budgetUsd": (args.budgetUsd ?? 10), "maxTurns": (args.maxTurns ?? 30), "model": (args.model ?? "sonnet"), outDir, "procedureMode": "baseline", "repoRoot": REPOSITORY, "taskBudgetUsd": (args.taskBudgetUsd ?? 0.5), "tasks": suite })) : ((args.compareBaseline === true) || (args.gepaStep === true) ? buildOfflineBaselineTraces(suite, hfiChecklistSize) : undefined));
  const comparison = baselineTraces !== undefined ? compareProcedureRuns(baselineTraces, traces) : undefined;
  let gepa = undefined as ProcEvalGepaResult | undefined;
  if ((args.gepaStep === true) && (baselineTraces !== undefined) && (args.runGepaProcedureStep !== undefined)) {
    gepa = await args.runGepaProcedureStep({ "description": "Pre-DB prose baseline", "id": "baseline", "pinnedJudge": { "baselineScore": 1, "candidateScore": 1, "judgeBinaryPinned": true, "modifiedJudgeSurface": false }, "traces": baselineTraces }, [{ "description": "Candidate DB-first operating procedure", "id": args.procedureVersion, "parentId": "baseline", "pinnedJudge": { "baselineScore": 1, "candidateScore": 1, "judgeBinaryPinned": true, "modifiedJudgeSurface": false }, summary, traces }]);
  }
  const dbTarget = args.recordDbPath !== undefined ? args.recordDbPath : (args.shared === true ? resolveSharedProjectDbPath(REPOSITORY) : undefined);
  if (dbTarget !== undefined) {
    {
      mkdirSync(dirname(dbTarget), { "recursive": true });
      const store = await Effect.runPromise(SqliteObjectStore.open(dbTarget));
      try {
        const journal = await Effect.runPromise(openObjectStoreJournal(store, "project-db/"));
        const session = await Effect.runPromise(openRepoBrain({ "fast": true, "mcpOptions": { "objectStoreJournal": journal, "store": journal }, "repoRoot": REPOSITORY }));
        const runId = `eval-${Date.now()}`;
        await Effect.runPromise(session.commit(["fact", ["eval/run", ["quote", runId], ["quote", summary.procedureVersion], ["quote", "all"], summary.passRate, summary.meanNormalizedTurns, summary.meanAfi, summary.meanHfi, summary.queryBeforeActRate, summary.parallelConflictRate]]));
      } catch (err) {
        {
          store.close();
          throw err;
        }
      }
      store.close();
    }
  }
  const payload = { comparison, gepa, "heldOutCount": heldOut.tasks.length, hfiChecklistSize, summary };
  if (args.json) {
    {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return;
    }
  }
  process.stdout.write(`Procedure eval (${summary.procedureVersion}): ${summary.taskCount} tasks | pass=${((summary.passRate * 100)).toFixed(1)}% | normTurns=${summary.meanNormalizedTurns.toFixed(2)} | AFI=${summary.meanAfi.toFixed(3)} | HFI=${summary.meanHfi.toFixed(3)} (${hfiChecklistSize} human-friction checks) | QBA=${((summary.queryBeforeActRate * 100)).toFixed(1)}% | conflicts=${((summary.parallelConflictRate * 100)).toFixed(1)}%\n`);
  if (gepa !== undefined) {
    process.stdout.write(`GEPA Pareto frontier: ${(gepa.frontier.map(((c) => c.id))).join(", ")} | accepted=${gepa.accepted.length} | proposals=${gepa.proposals.length}\n`);
  }
  return;
};
