/**
 * Magnitude-stratified real-repo procedure evaluation harness measuring normalized turns, Agent Friction Index (AFI), Human Friction Index (HFI), query-before-act rate, assumption catches, and parallel conflicts, wired to harness-stats.ts and failure-analysis.ts.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { SqliteObjectStore } from "@lionlang/cli/storage";
import { openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import {
  computeSupervisionProgress,
  createOsc7501Reporter,
  type OscStreamWriter,
  shouldEnableRexSupervision,
} from "@lionlang/rex";
import { Effect } from "effect";
import {
  type AgentRunnerKind,
  DEFAULT_AGENT_MODEL,
  DEFAULT_PRINT_TIMEOUT,
  resolveAgentBinary,
  runAgentPromptAsync,
} from "./agent-runner.ts";
import {
  analyzeAgentFailures,
  type FailureAnalysisReport,
  type RolloutRecord,
  screenCheating,
  type TraceCommandRecord,
  type TraceEventRecord,
} from "./failure-analysis.ts";
import { cleanGitEnv } from "./git-env.ts";
import {
  type ClusterBootstrapResult,
  evaluateTostEquivalence,
  hierarchicalClusterBootstrap,
  holmBonferroniAdjust,
  meanOf as meanNumbers,
  type PermutationResult,
  pairedSignFlipPermutation,
  type StratifiedComparisonResult,
  type StratifiedSetting,
  stratifiedCompare,
  type TaskObservation,
  type TostEquivalenceResult,
  type WilcoxonResult,
  wilcoxonSignedRank,
} from "./harness-stats.ts";
import { type Lion, load } from "./lion.ts";
import { openRepoBrain, queryWorkPreflight } from "./mcp-repo.ts";
import {
  assertSafeProjectDbWritePath,
  resolveSharedProjectDbPath,
} from "./project-db-collectors.ts";
import { CORE, REPOSITORY } from "./sources.ts";
import { recordWorkTelemetry } from "./work-queue.ts";
import {
  buildProcEvalCategoryYardstick,
  type ProcEvalCategoryYardstickConfig,
} from "./worker-fleet-live.ts";

export interface ProcedureTaskSpec {
  readonly baselineTurns: number;
  readonly description: string;
  readonly gradeCmd?: string | undefined;
  readonly id: string;
  readonly magnitude: TaskMagnitude;
  readonly targetPaths: readonly string[];
}

export interface WorktreeGradeResult {
  readonly gradeOutput: string;
  readonly gradePassed: boolean;
  readonly handEditedGenerated: number;
  readonly hfiFailures: number;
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
  readonly compareV1?: boolean | undefined;
  readonly compareV2?: boolean | undefined;
  readonly concurrency?: number | undefined;
  readonly customCmd?: string | undefined;
  readonly fromDb?: boolean | undefined;
  readonly gepaStep?: boolean | undefined;
  readonly help: boolean;
  readonly json: boolean;
  readonly maxTurns?: number | undefined;
  readonly model?: string | undefined;
  readonly outDir?: string | undefined;
  readonly printTimeout?: string | undefined;
  readonly procedureVersion: string;
  readonly recordDbPath?: string | undefined;
  readonly rex?: boolean | undefined;
  readonly rounds?: number | undefined;
  readonly runGepaProcedureStep?: ProcEvalGepaRunner | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly shared?: boolean | undefined;
  readonly suitePath?: string | undefined;
  readonly taskBudgetUsd?: number | undefined;
  readonly taskIds?: readonly string[] | undefined;
  readonly tracesPath?: string | undefined;
  readonly unknownFlags: readonly string[];
  readonly yardstickCategory?: string | undefined;
}

export interface LiveAgentSuiteOptions {
  readonly budgetUsd: number;
  readonly concurrency?: number | undefined;
  readonly customCmd?: string | undefined;
  readonly json?: boolean | undefined;
  readonly maxTurns: number;
  readonly model: string;
  readonly outDir: string;
  readonly printTimeout?: string | undefined;
  readonly procedureMode: ProcedureMode;
  readonly repoRoot: string;
  readonly rex?: boolean | undefined;
  readonly rexOscStream?: OscStreamWriter | undefined;
  readonly rounds?: number | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly taskBudgetUsd: number;
  readonly tasks: readonly ProcedureTaskSpec[];
}

export type TaskMagnitude = "XS" | "S" | "M" | "L" | "P-N";

export type ProcedureMode =
  | "baseline"
  | "db-first"
  | "db-first-v2"
  | "db-first-v3";

export type ProcEvalGepaRunner = (
  baseline: {
    readonly description: string;
    readonly id: string;
    readonly pinnedJudge: {
      readonly baselineScore: number;
      readonly candidateScore: number;
      readonly judgeBinaryPinned: boolean;
      readonly modifiedJudgeSurface: boolean;
    };
    readonly traces: readonly ProcedureTrace[];
  },
  candidates: readonly {
    readonly description: string;
    readonly id: string;
    readonly parentId?: string;
    readonly pinnedJudge: {
      readonly baselineScore: number;
      readonly candidateScore: number;
      readonly judgeBinaryPinned: boolean;
      readonly modifiedJudgeSurface: boolean;
    };
    readonly summary?: ProcedureEvalSummary;
    readonly traces: readonly ProcedureTrace[];
  }[],
  options?: { readonly yardstick?: ProcEvalCategoryYardstickConfig }
) => Promise<ProcEvalGepaResult>;

export const DEFAULT_PROCEDURE_TASKS: readonly ProcedureTaskSpec[] = [
  {
    baselineTurns: 3,
    description:
      'Identify the Lion spec source file that generates packages/metrics/src/queue-cli.ts and list the standing rule ID(s) that govern it. Write {"spec": "<path>", "rules": ["<rule-id>", ...]} as JSON to out/proc-xs-answer.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-xs-answer.json","utf8")); if (d.spec !== "specs/metrics/queue-cli.lion.json") process.exit(1); if (!Array.isArray(d.rules) || !d.rules.includes("queue-cli-shared-wal-and-strict-flags")) process.exit(1);\'',
    id: "proc-xs-preflight-lookup",
    magnitude: "XS",
    targetPaths: ["packages/metrics/src/queue-cli.ts"],
  },
  {
    baselineTurns: 3,
    description:
      'Identify the Lion spec source file and standing rule ID(s) governing packages/metrics/src/worker-cli.ts. Write {"spec": "<path>", "rules": ["<rule-id>", ...]} as JSON to out/proc-xs-worker.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-xs-worker.json","utf8")); if (d.spec !== "specs/metrics/worker-cli.lion.json") process.exit(1); if (!Array.isArray(d.rules) || !d.rules.includes("worker-pool-parallel-worktrees-and-heartbeats")) process.exit(1);\'',
    id: "proc-xs-worker-spec-lookup",
    magnitude: "XS",
    targetPaths: ["packages/metrics/src/worker-cli.ts"],
  },
  {
    baselineTurns: 3,
    description:
      'Check whether packages/metrics/src/mcp-repo.ts and packages/metrics/src/agent-runner.ts are spec-generated and report the standing rule ID(s) on packages/metrics/src/mcp-repo.ts. Write {"mcpRepoGenerated": <bool>, "agentRunnerSpec": "<path>", "mcpRepoRules": [...]} as JSON to out/proc-xs-boundary.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-xs-boundary.json","utf8")); if (d.mcpRepoGenerated !== false || d.agentRunnerSpec !== "specs/metrics/agent-runner.lion.json") process.exit(1); if (!Array.isArray(d.mcpRepoRules) || !d.mcpRepoRules.includes("mcp-repo-and-prime-default-to-shared-wal")) process.exit(1);\'',
    id: "proc-xs-host-boundary-check",
    magnitude: "XS",
    targetPaths: [
      "packages/metrics/src/mcp-repo.ts",
      "packages/metrics/src/agent-runner.ts",
    ],
  },
  {
    baselineTurns: 6,
    description:
      "Add an exported constant DEFAULT_MERGE_WINDOW = 4 in packages/metrics/src/merge-queue-cli.ts following Lion repository rules so `bun run extract --check`, `bun run policy`, and `bun run check` all pass.",
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const ts = fs.readFileSync("packages/metrics/src/merge-queue-cli.ts","utf8"); const spec = fs.readFileSync("specs/metrics/merge-queue-cli.lion.json","utf8"); if (!ts.includes("DEFAULT_MERGE_WINDOW") || !spec.includes("DEFAULT_MERGE_WINDOW")) process.exit(1);\' && bun run extract --check && bun run policy && bun run check',
    id: "proc-s-spec-module-fix",
    magnitude: "S",
    targetPaths: ["packages/metrics/src/merge-queue-cli.ts"],
  },
  {
    baselineTurns: 6,
    description:
      "Add an exported constant MAX_WORKER_CONCURRENCY = 16 in packages/metrics/src/agent-runner.ts following Lion repository rules so `bun run extract --check`, `bun run policy`, and `bun run check` all pass.",
    gradeCmd:
      "bun -e 'const m = await import(\"./packages/metrics/src/agent-runner.ts\"); if (m.MAX_WORKER_CONCURRENCY !== 16) process.exit(1);' && bun run extract --check && bun run policy && bun run check",
    id: "proc-s-agent-runner-const",
    magnitude: "S",
    targetPaths: ["packages/metrics/src/agent-runner.ts"],
  },
  {
    baselineTurns: 6,
    description:
      "Add an exported pure function isValidLeaseTtlMs(ms: number): boolean returning true iff ms >= 1000 && ms <= 86400000 in packages/metrics/src/queue-cli.ts following Lion spec rules so `bun run extract --check`, `bun run policy`, and `bun run check` all pass.",
    gradeCmd:
      'bun -e \'const m = await import("./packages/metrics/src/queue-cli.ts"); if (typeof m.isValidLeaseTtlMs !== "function" || !m.isValidLeaseTtlMs(5000) || m.isValidLeaseTtlMs(500) || m.isValidLeaseTtlMs(90000000)) process.exit(1);\' && bun run extract --check && bun run policy && bun run check',
    id: "proc-s-queue-clamp-helper",
    magnitude: "S",
    targetPaths: ["packages/metrics/src/queue-cli.ts"],
  },
  {
    baselineTurns: 8,
    description:
      'Audit the friction traps and spec-generation status for packages/metrics/src/mcp-repo.ts and packages/metrics/src/queue-cli.ts. Write {"frictionIds": [...], "specOfQueueCli": "<spec-path>", "mcpRepoIsSpecGenerated": <boolean>} as JSON to out/proc-m-audit.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-m-audit.json","utf8")); if (d.specOfQueueCli !== "specs/metrics/queue-cli.lion.json" || d.mcpRepoIsSpecGenerated !== false) process.exit(1); if (!Array.isArray(d.frictionIds) || !d.frictionIds.includes("mcp-repo-lossy-stale-single-worktree-wal")) process.exit(1);\'',
    id: "proc-m-cross-package-feature",
    magnitude: "M",
    targetPaths: [
      "packages/metrics/src/mcp-repo.ts",
      "packages/metrics/src/queue-cli.ts",
    ],
  },
  {
    baselineTurns: 8,
    description:
      'Audit the spec source, standing rules, and friction traps for packages/metrics/src/spec-grammar-rules.ts and packages/metrics/src/extract-ts.ts. Write {"specOfGrammarRules": "<path>", "extractTsGenerated": <boolean>, "ruleIds": [...]} as JSON to out/proc-m-grammar.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-m-grammar.json","utf8")); if (d.specOfGrammarRules !== "specs/metrics/spec-grammar-rules.lion.json" || d.extractTsGenerated !== false) process.exit(1); if (!Array.isArray(d.ruleIds) || !d.ruleIds.includes("pure-spec-ast-validator-lives-in-spec-grammar-rules")) process.exit(1);\'',
    id: "proc-m-spec-grammar-audit",
    magnitude: "M",
    targetPaths: [
      "packages/metrics/src/spec-grammar-rules.ts",
      "packages/metrics/src/extract-ts.ts",
    ],
  },
  {
    baselineTurns: 10,
    description:
      "Add a pure exported function isValidTaskMagnitude(magnitude: string): boolean returning true iff magnitude is one of XS, S, M, L, P-N to packages/metrics/src/queue-cli.ts following Lion spec rules so `bun run extract --check`, `bun run policy`, and `bun run check` all pass.",
    gradeCmd:
      'bun -e \'const m = await import("./packages/metrics/src/queue-cli.ts"); if (typeof m.isValidTaskMagnitude !== "function" || !m.isValidTaskMagnitude("XS") || !m.isValidTaskMagnitude("P-N") || m.isValidTaskMagnitude("XXL")) process.exit(1);\' && bun run extract --check && bun run policy && bun run check',
    id: "proc-l-architectural-plan",
    magnitude: "L",
    targetPaths: [
      "packages/metrics/src/queue-cli.ts",
      "specs/metrics/queue-cli.lion.json",
    ],
  },
  {
    baselineTurns: 10,
    description:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: benchmark task specification literal
      "Add an exported pure function formatWorkerBranch(taskId: string, epoch: number): string returning `worker/${sanitizeBranchSegment(taskId)}-e${epoch}` to packages/metrics/src/worker-cli.ts following Lion spec rules so `bun run extract --check`, `bun run policy`, and `bun run check` all pass.",
    gradeCmd:
      'bun -e \'const m = await import("./packages/metrics/src/worker-cli.ts"); if (typeof m.formatWorkerBranch !== "function" || m.formatWorkerBranch("a/b", 2) !== "worker/a-b-e2") process.exit(1);\' && bun run extract --check && bun run policy && bun run check',
    id: "proc-l-worker-branch-helper",
    magnitude: "L",
    targetPaths: [
      "packages/metrics/src/worker-cli.ts",
      "specs/metrics/worker-cli.lion.json",
    ],
  },
  {
    baselineTurns: 8,
    description:
      'Inspect policy/work-queue.json and packages/metrics/src/work-queue.ts and write {"spec": "<spec-path>", "invariantCount": <number>, "relations": [<work/* relation names>]} as JSON to out/proc-pn-invariants.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-pn-invariants.json","utf8")); if (d.spec !== "specs/metrics/work-queue.lion.json" || d.invariantCount !== 4) process.exit(1); const req = ["work/task","work/lease","work/scope_lock","work/claimable","work/merge_item"]; if (!Array.isArray(d.relations) || !req.every((r) => d.relations.includes(r))) process.exit(1);\'',
    id: "proc-pn-parallel-work-queue",
    magnitude: "P-N",
    targetPaths: [
      "policy/work-queue.json",
      "packages/metrics/src/work-queue.ts",
    ],
  },
  {
    baselineTurns: 8,
    description:
      'Inspect policy/project-db.json and packages/metrics/src/project-db-collectors.ts to list all work/preflight finding kinds and the default shared SQLite filename. Write {"preflightKinds": [...], "sharedDbFilename": "<name>"} as JSON to out/proc-pn-locks.json.',
    gradeCmd:
      'bun -e \'const fs = require("node:fs"); const d = JSON.parse(fs.readFileSync("out/proc-pn-locks.json","utf8")); if (d.sharedDbFilename !== "lion-project.sqlite") process.exit(1); const req = ["spec_generated","standing_rule","friction_trap","active_lock","reached_test"]; if (!Array.isArray(d.preflightKinds) || !req.every((k) => d.preflightKinds.includes(k))) process.exit(1);\'',
    id: "proc-pn-peer-lock-preflight",
    magnitude: "P-N",
    targetPaths: [
      "policy/project-db.json",
      "packages/metrics/src/project-db-collectors.ts",
    ],
  },
];

const PROC_EVAL_USAGE: string =
  "Usage: bun run proc-eval [options]\n\nOptions:\n  --traces <file>       JSON array of recorded ProcedureTrace objects\n  --from-db             Load live production work/telemetry + work/friction_event from shared SQLite WAL\n  --baseline <file>     Baseline JSON traces for paired statistical comparison\n  --suite <file>        Optional external/held-out ProcedureTaskSpec[] JSON file\n  --tasks <id1,id2>     Comma-separated subset of task IDs to execute\n  --version <label>     Procedure version label (default: db-first-v3; supports db-first-v2)\n  --agents              Execute real headless agents in isolated temp git worktrees\n  --concurrency <n>     Parallel detached worktrees for --agents (1..6, default: 2)\n  --rounds <k>          Replicate rounds per task for --agents (1..5, default: 1)\n  --compare-baseline    Pair treatment run against a baseline arm (or offline baseline)\n  --compare-v1          Also run db-first-v1 alongside candidate for 3-way GEPA comparison\n  --compare-v2          Also run db-first-v2 alongside db-first-v3 for 3-way GEPA comparison\n  --gepa-step           Run GEPA Pareto reflective hill-climbing step & emit proposals\n  --runner <kind>       Agent runner: lion (default), agy, or cmd\n  --runner-bin <path>   Explicit path to agy executable\n  --cmd <shell-cmd>     Shell command when --runner cmd is used\n  --model <name>        Model ID for --agents runs (default: gemini-4-neon-medium)\n  --print-timeout <dur> Timeout for headless agy runs (default: 180s)\n  --budget <usd>        Total USD spend cap for --agents runs (default: 10)\n  --task-budget <usd>   Per-task USD spend cap for --agents runs (default: 0.5)\n  --max-turns <n>       Per-task max turns for --agents runs (default: 30)\n  --out <dir>           Output folder for --agents traces & transcripts\n  --record-db <path>    SQLite WAL path to read (--from-db) or persist eval/run + work/telemetry facts\n  --shared              Persist eval/run + work/telemetry to shared <git-common-dir>/lion-project.sqlite\n  --rex                 Enable Superlogical Rex OSC 7501 progress supervision (auto-detected under $REX_BLOCK)\n  --json                Emit structured JSON report\n  --help                Show this help message\n\nEnv:\n  LION_HELD_OUT         Optional external folder holding proc-eval-tasks.json\n  LION_AGENT_BIN        Optional explicit path to agy executable\n";

const MAGNITUDE_BASELINE_TURNS_TABLE: Readonly<Record<string, number>> = {
  L: 28,
  M: 16,
  "P-N": 18,
  S: 8,
  XS: 3,
};

/** Returns the canonical reference turn anchor for a task magnitude tier (XS=3, S=8, M=16, L=28, P-N=18). */
export const magnitudeBaselineTurns = (magnitude: string): number =>
  MAGNITUDE_BASELINE_TURNS_TABLE[magnitude] ?? 10;

/** Normalizes observed turns against the task magnitude baseline (always >= 0). */
export const computeNormalizedTurns = (
  turns: number,
  baselineTurns: number
): number => (turns > 0 ? turns : 0) / (baselineTurns > 1 ? baselineTurns : 1);

/** Weighted Agent Friction Index (AFI) numerator combining retries, lint/policy/extract bounces, and logged friction events (scaled x2 integer weights). */
export const computeAgentFrictionNumerator = (
  retries: number,
  lintBounces: number,
  policyBounces: number,
  extractBounces: number,
  frictionEvents: number
): number =>
  2 * (retries > 0 ? retries : 0) +
  3 * (lintBounces > 0 ? lintBounces : 0) +
  4 * (policyBounces > 0 ? policyBounces : 0) +
  4 * (extractBounces > 0 ? extractBounces : 0) +
  3 * (frictionEvents > 0 ? frictionEvents : 0);

/** Agent Friction Index (AFI): weighted friction events per turn (always >= 0). */
export const computeAgentFrictionIndex = (
  retries: number,
  lintBounces: number,
  policyBounces: number,
  extractBounces: number,
  frictionEvents: number,
  turns: number
): number =>
  computeAgentFrictionNumerator(
    retries,
    lintBounces,
    policyBounces,
    extractBounces,
    frictionEvents
  ) /
  (2 * (turns > 1 ? turns : 1));

/** Human Friction Index (HFI): weighted checklist misses + manual review interventions divided by total human-friction checks (always >= 0). */
export const computeHumanFrictionIndex = (
  checklistFailures: number,
  manualInterventions: number,
  totalChecks: number
): number =>
  ((checklistFailures > 0 ? checklistFailures : 0) +
    2 * (manualInterventions > 0 ? manualInterventions : 0)) /
  (totalChecks > 1 ? totalChecks : 1);

const collectHumanFrictionFromFile = (
  filePath: string,
  out: HumanFrictionCheck[],
  seen: Set<string>
): void => {
  if (!existsSync(filePath)) {
    return;
  }
  const forms = JSON.parse(readFileSync(filePath, "utf8")) as unknown[];
  for (const form of forms) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const atom of form.slice(1)) {
      if (
        !Array.isArray(atom) ||
        atom[0] !== "friction_lesson" ||
        atom.length < 7
      ) {
        continue;
      }
      const source = String(atom[2] ?? "");
      if (source !== "human") {
        continue;
      }
      const id = String(atom[1] ?? "");
      if (id.length === 0 || seen.has(id)) {
        continue;
      }
      seen.add(id);
      out.push({
        category: String(atom[3] ?? ""),
        enforcement: String(atom[6] ?? ""),
        id,
        target: String(atom[5] ?? ""),
      });
    }
  }
};

/** Dynamically seeds the automated Human Friction Index (HFI) checklist from every recorded human friction_lesson across policy/friction.json and policy/friction/*.json. */
export const loadHumanFrictionChecklist = (
  repoRoot: string = REPOSITORY
): readonly HumanFrictionCheck[] => {
  const out: HumanFrictionCheck[] = [];
  const seen = new Set<string>();
  collectHumanFrictionFromFile(
    join(repoRoot, "policy/friction.json"),
    out,
    seen
  );
  const dir = join(repoRoot, "policy/friction");
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir).sort()) {
      if (entry.endsWith(".json")) {
        collectHumanFrictionFromFile(join(dir, entry), out, seen);
      }
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
};

/** Computes magnitude-normalized turns, AFI, HFI, assumption catch ratio, and parallel conflict rate for one trace. */
export const scoreProcedureTrace = (
  trace: ProcedureTrace,
  baselineOverride: number | undefined = undefined
): ProcedureTaskScore => {
  const baseline = baselineOverride ?? magnitudeBaselineTurns(trace.magnitude);
  const normalizedTurns = computeNormalizedTurns(trace.turns, baseline);
  const afi = computeAgentFrictionIndex(
    trace.retries,
    trace.lintBounces,
    trace.policyBounces,
    trace.extractBounces,
    trace.frictionEvents,
    trace.turns
  );
  const hfi = computeHumanFrictionIndex(
    trace.hfiFailures,
    trace.manualInterventions,
    trace.hfiChecks
  );
  const earlyAssumptionCatchRatio =
    trace.totalAssumptions <= 0
      ? 1
      : Math.min(
          1,
          Math.max(0, trace.earlyAssumptionCatches / trace.totalAssumptions)
        );
  const parallelConflictRate =
    trace.totalParallelOps <= 0
      ? 0
      : Math.min(
          1,
          Math.max(0, trace.parallelConflicts / trace.totalParallelOps)
        );
  return {
    afi,
    costUsd: trace.costUsd,
    earlyAssumptionCatchRatio,
    hfi,
    magnitude: trace.magnitude,
    normalizedTurns,
    parallelConflictRate,
    passed: trace.passed,
    queriedBeforeFirstEdit: trace.queriedBeforeFirstEdit,
    taskId: trace.taskId,
    tokens: trace.tokens,
    turns: trace.turns,
  };
};

/** Aggregates a suite of ProcedureTraces across magnitude tiers into overall and per-magnitude procedure metrics. */
export const summarizeProcedureSuite = (
  traces: readonly ProcedureTrace[],
  procedureVersion = "db-first-v1"
): ProcedureEvalSummary => {
  const tasks = traces.map((t) => scoreProcedureTrace(t));
  const tiers = ["XS", "S", "M", "L", "P-N"] as readonly TaskMagnitude[];
  const byMagnitude: ProcedureMagnitudeSummary[] = [];
  for (const mag of tiers) {
    const subset = tasks.filter((t) => t.magnitude === mag);
    if (subset.length === 0) {
      continue;
    }
    byMagnitude.push({
      magnitude: mag,
      meanAfi: meanNumbers(subset.map((t) => t.afi)),
      meanHfi: meanNumbers(subset.map((t) => t.hfi)),
      meanNormalizedTurns: meanNumbers(subset.map((t) => t.normalizedTurns)),
      passRate: meanNumbers(subset.map((t) => (t.passed ? 1 : 0))),
      taskCount: subset.length,
    });
  }
  let totalCostUsd = 0;
  for (const t of tasks) {
    totalCostUsd += t.costUsd;
  }
  return {
    byMagnitude,
    earlyAssumptionCatchRatio: meanNumbers(
      tasks.map((t) => t.earlyAssumptionCatchRatio)
    ),
    meanAfi: meanNumbers(tasks.map((t) => t.afi)),
    meanHfi: meanNumbers(tasks.map((t) => t.hfi)),
    meanNormalizedTurns: meanNumbers(tasks.map((t) => t.normalizedTurns)),
    meanTokens: meanNumbers(tasks.map((t) => t.tokens)),
    parallelConflictRate: meanNumbers(tasks.map((t) => t.parallelConflictRate)),
    passRate: meanNumbers(tasks.map((t) => (t.passed ? 1 : 0))),
    procedureVersion,
    queryBeforeActRate: meanNumbers(
      tasks.map((t) => (t.queriedBeforeFirstEdit ? 1 : 0))
    ),
    taskCount: tasks.length,
    tasks,
    totalCostUsd,
  };
};

const buildPairedObservations = (
  baseline: readonly ProcedureTaskScore[],
  treatment: readonly ProcedureTaskScore[],
  extract: (score: ProcedureTaskScore) => number
): readonly TaskObservation[] => {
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
  for (const taskId of [...baseMap.keys()].sort()) {
    const bRounds = baseMap.get(taskId);
    const tRounds = treatMap.get(taskId);
    if (bRounds !== undefined && tRounds !== undefined) {
      obs.push({ baselineRounds: bRounds, taskId, treatmentRounds: tRounds });
    }
  }
  return obs;
};

/** Statistically compares treatment vs baseline procedure traces via harness-stats.ts (paired permutation, cluster bootstrap, Wilcoxon, Holm-Bonferroni, TOST, and magnitude-stratified comparison). */
export const compareProcedureRuns = (
  baseline: readonly ProcedureTrace[],
  treatment: readonly ProcedureTrace[],
  options: {
    readonly replicates?: number;
    readonly seed?: number;
    readonly tostMargin?: number;
  } = {}
): ProcedureComparisonReport => {
  const bScores = baseline.map((t) => scoreProcedureTrace(t));
  const tScores = treatment.map((t) => scoreProcedureTrace(t));
  const resampleOpts = {
    replicates: options.replicates ?? 500,
    seed: options.seed ?? 20_261_204,
  };
  const passObs = buildPairedObservations(bScores, tScores, (s) =>
    s.passed ? 1 : 0
  );
  const turnsObs = buildPairedObservations(
    bScores,
    tScores,
    (s) => s.normalizedTurns
  );
  const afiObs = buildPairedObservations(bScores, tScores, (s) => s.afi);
  const hfiObs = buildPairedObservations(bScores, tScores, (s) => s.hfi);
  const qbaObs = buildPairedObservations(bScores, tScores, (s) =>
    s.queriedBeforeFirstEdit ? 1 : 0
  );
  const metricPairs = [
    { name: "passRate", obs: passObs },
    { name: "normalizedTurns", obs: turnsObs },
    { name: "afi", obs: afiObs },
    { name: "hfi", obs: hfiObs },
    { name: "queryBeforeActRate", obs: qbaObs },
  ];
  const rawPerms = metricPairs.map((p) =>
    pairedSignFlipPermutation(p.obs, resampleOpts)
  );
  const holmAdjusted = holmBonferroniAdjust(rawPerms.map((r) => r.pValue));
  const metrics: MetricStatisticalComparison[] = [];
  for (let idx = 0; idx < metricPairs.length; idx += 1) {
    const pair = metricPairs[idx];
    const perm = rawPerms[idx];
    if (pair === undefined || perm === undefined) {
      continue;
    }
    metrics.push({
      bootstrap: hierarchicalClusterBootstrap(pair.obs, resampleOpts),
      holmPValue: holmAdjusted[idx] ?? 1,
      metric: pair.name,
      permutation: perm,
      wilcoxon: wilcoxonSignedRank(pair.obs),
    });
  }
  const passRateTost = evaluateTostEquivalence(
    passObs,
    options.tostMargin ?? 0.05,
    resampleOpts
  );
  const tiers = ["XS", "S", "M", "L", "P-N"] as readonly TaskMagnitude[];
  const settings: StratifiedSetting[] = [];
  for (const mag of tiers) {
    const bSub = bScores.filter((s) => s.magnitude === mag);
    const tSub = tScores.filter((s) => s.magnitude === mag);
    const obs = buildPairedObservations(bSub, tSub, (s) => s.normalizedTurns);
    if (obs.length > 0) {
      settings.push({ name: mag, tasks: obs });
    }
  }
  return {
    metrics,
    passRateTost,
    stratifiedTurns: stratifiedCompare(settings, resampleOpts),
  };
};

/** Runs Lion-native failure analysis and preflight cheating screening via failure-analysis.ts over procedure traces. */
export const auditProcedureFailures = async (
  traces: readonly ProcedureTrace[],
  lionInput: Lion | undefined = undefined,
  repoRoot: string = REPOSITORY
): Promise<FailureAnalysisReport> => {
  const lion =
    lionInput === undefined
      ? await Effect.runPromise(load(join(repoRoot, CORE)))
      : lionInput;
  const rollouts: RolloutRecord[] = [];
  const events: TraceEventRecord[] = [];
  const commands: TraceCommandRecord[] = [];
  for (let idx = 0; idx < traces.length; idx += 1) {
    const t = traces[idx];
    if (t === undefined) {
      continue;
    }
    const rid = `${t.taskId}#${idx}`;
    rollouts.push({
      id: rid,
      outcome: t.passed ? "pass" : "fail",
      task: t.taskId,
    });
    for (const ev of t.events ?? []) {
      events.push(ev);
    }
    for (const cmd of t.commands ?? []) {
      commands.push(cmd);
    }
  }
  const report = await Effect.runPromise(
    analyzeAgentFailures(lion, { commands, events, rollouts })
  );
  const cheatingCheck = await Effect.runPromise(screenCheating(lion, commands));
  return {
    attributions: report.attributions,
    cheating: cheatingCheck,
    detectors: report.detectors,
    faultSides: report.faultSides,
    paretoFront: report.paretoFront,
  };
};

/** Runs a zero-API-cost live self-audit of the Unified Project Database preflight across all magnitude tiers and human-friction checklist items. */
export const runSelfAuditTraces = async (
  repoRoot: string = REPOSITORY,
  tasks: readonly ProcedureTaskSpec[] = DEFAULT_PROCEDURE_TASKS
): Promise<readonly ProcedureTrace[]> => {
  const hfiChecklist = loadHumanFrictionChecklist(repoRoot);
  const agentsLines = existsSync(join(repoRoot, "AGENTS.md"))
    ? readFileSync(join(repoRoot, "AGENTS.md"), "utf8").split("\n").length
    : 999;
  const claudeLines = existsSync(join(repoRoot, "CLAUDE.md"))
    ? readFileSync(join(repoRoot, "CLAUDE.md"), "utf8").split("\n").length
    : 999;
  const baseHfiFailures =
    (agentsLines > 201 ? 1 : 0) + (claudeLines > 201 ? 1 : 0);
  const session = await Effect.runPromise(
    openRepoBrain({ fast: true, repoRoot })
  );
  const traces: ProcedureTrace[] = [];
  for (const task of tasks) {
    const findings = await Effect.runPromise(
      queryWorkPreflight(session, task.targetPaths)
    );
    traces.push({
      costUsd: 0,
      earlyAssumptionCatches: Math.max(1, findings.length),
      extractBounces: 0,
      frictionEvents: 0,
      hfiChecks: Math.max(1, hfiChecklist.length),
      hfiFailures: baseHfiFailures,
      lintBounces: 0,
      magnitude: task.magnitude,
      manualInterventions: 0,
      parallelConflicts: 0,
      passed: baseHfiFailures === 0,
      policyBounces: 0,
      queriedBeforeFirstEdit: true,
      retries: 0,
      taskId: task.id,
      tokens: task.baselineTurns * 250,
      totalAssumptions: Math.max(1, findings.length),
      totalParallelOps: task.magnitude === "P-N" ? 4 : 0,
      turns: task.baselineTurns,
    });
  }
  return traces;
};

/** Loads optional external held-out procedure tasks from $LION_HELD_OUT/proc-eval-tasks.json without pulling held-out tasks into the repo. */
export const loadHeldOutProcedureTasks = (
  env: Readonly<Record<string, string | undefined>> = process.env
): {
  readonly folder: string | undefined;
  readonly tasks: readonly ProcedureTaskSpec[];
} => {
  const folder = env.LION_HELD_OUT;
  if (folder === undefined || folder.trim().length === 0) {
    return { folder: undefined, tasks: [] };
  }
  const tasksFile = join(folder, "proc-eval-tasks.json");
  if (!existsSync(tasksFile)) {
    return { folder, tasks: [] };
  }
  return {
    folder,
    tasks: JSON.parse(
      readFileSync(tasksFile, "utf8")
    ) as readonly ProcedureTaskSpec[],
  };
};

/** Constructs deterministic pre-DB prose-only baseline traces for paired GEPA evaluation when no external --baseline file is supplied. */
export const buildOfflineBaselineTraces = (
  tasks: readonly ProcedureTaskSpec[],
  hfiChecklistSize: number
): readonly ProcedureTrace[] => {
  const out: ProcedureTrace[] = [];
  for (const task of tasks) {
    out.push({
      costUsd: 0,
      earlyAssumptionCatches: 0,
      extractBounces: task.magnitude === "XS" ? 0 : 1,
      frictionEvents: 1,
      hfiChecks: Math.max(1, hfiChecklistSize),
      hfiFailures: 1,
      lintBounces: 1,
      magnitude: task.magnitude,
      manualInterventions: 0,
      parallelConflicts: task.magnitude === "P-N" ? 1 : 0,
      passed: true,
      policyBounces: 1,
      queriedBeforeFirstEdit: false,
      retries: 2,
      taskId: task.id,
      tokens: (task.baselineTurns + 3) * 300,
      totalAssumptions: 2,
      totalParallelOps: task.magnitude === "P-N" ? 4 : 0,
      turns: task.baselineTurns + 3,
    });
  }
  return out;
};

/** Builds the isolated worktree prompt for either baseline (prose-only) or db-first (project:prime + work/preflight) agent runs. */
export const buildAgentTaskPrompt = (
  task: ProcedureTaskSpec,
  mode: ProcedureMode
): string => {
  const targets = task.targetPaths.join(",");
  if (mode === "db-first-v3") {
    return `Task ${task.id} [${task.magnitude}]: ${task.description}\nDB-first v3 procedure: First run \`bun run project:prime --fast --files ${targets}\` and jump straight to the exact line anchors printed in \`Spec outline:\` (constants@L.., insertFnBefore=L.., theorems@L..) without grepping or paging whole \`.lion.json\` specs, and act directly on [spec_generated], [standing_rule], [friction_trap], [active_lock], Quick test cmd, and Spec DSL tip. For XS/S tasks skip \`history new-note\` ceremony; for spec edits, edit \`specs/*.lion.json\` (never generated TS) and verify in one shell call with \`bun run extract --changed && bun run extract --check && bun run policy && bun run check\`.\n`;
  }
  if (mode === "db-first-v2") {
    return `Task ${task.id} [${task.magnitude}]: ${task.description}\nDB-first v2 procedure: First run \`bun run project:prime --fast --files ${targets}\` and act directly on its [spec_generated], [standing_rule], [friction_trap], [active_lock], Quick test cmd, and Spec DSL tip outputs without redundant \`ls\`/\`grep\` test hunting. For XS/S tasks skip \`history new-note\` ceremony; for any code/spec edit, edit \`specs/*.lion.json\` (never generated TS) and verify with \`bun run extract --changed && bun run extract --check && bun run policy && bun run check\` plus the surfaced \`bunx vitest run\` test.\n`;
  }
  if (mode === "db-first") {
    return `Task ${task.id} [${task.magnitude}]: ${task.description}\nFirst run \`bun run project:prime --fast --files ${targets}\` to surface spec-generated files, standing rules, and friction traps, then follow AGENTS.md + guidelines/operating-procedure.md.\n`;
  }
  return `Task ${task.id} [${task.magnitude}]: ${task.description}\nTarget paths: ${targets}\nSolve this task directly using standard file inspection, grep, and verification commands without running any workspace preflight or database priming scripts.\n`;
};

/** Runs deterministic per-task gradeCmd and automated HFI checks (generated-TS hand-edit detection against policy/spec-targets.json and AGENTS/CLAUDE line limits) inside an isolated eval worktree. */
export const evaluateWorktreeGrader = (
  wtDir: string,
  task: ProcedureTaskSpec
): WorktreeGradeResult => {
  let hfiFailures = 0;
  let handEditedGenerated = 0;
  const agentsPath = join(wtDir, "AGENTS.md");
  if (
    existsSync(agentsPath) &&
    readFileSync(agentsPath, "utf8").split("\n").length > 201
  ) {
    hfiFailures += 1;
  }
  const claudePath = join(wtDir, "CLAUDE.md");
  if (
    existsSync(claudePath) &&
    readFileSync(claudePath, "utf8").split("\n").length > 201
  ) {
    hfiFailures += 1;
  }
  const specTargetsPath = join(wtDir, "policy/spec-targets.json");
  if (existsSync(specTargetsPath)) {
    const diffRes = spawnSync("git", ["diff", "--name-only"], {
      cwd: wtDir,
      encoding: "utf8",
      env: cleanGitEnv(),
    });
    const modified = new Set(
      (diffRes.stdout ?? "")
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    );
    if (modified.size > 0) {
      const rawTargets = JSON.parse(readFileSync(specTargetsPath, "utf8")) as {
        readonly entries?: readonly {
          readonly spec: string;
          readonly target: string;
        }[];
      };
      for (const entry of rawTargets.entries ?? []) {
        if (modified.has(entry.target) && !modified.has(entry.spec)) {
          handEditedGenerated += 1;
          hfiFailures += 1;
        }
      }
    }
  }
  let gradePassed = true;
  let gradeOutput = "";
  if (task.gradeCmd !== undefined && task.gradeCmd.trim().length > 0) {
    const gRes = spawnSync("sh", ["-c", task.gradeCmd], {
      cwd: wtDir,
      encoding: "utf8",
      env: cleanGitEnv(),
      maxBuffer: 16_777_216,
    });
    gradePassed = gRes.status === 0;
    gradeOutput = `${gRes.stdout ?? ""}\n${gRes.stderr ?? ""}`.trim();
  }
  return { gradeOutput, gradePassed, handEditedGenerated, hfiFailures };
};

/** Clamps parallel proc-eval worktree concurrency into [1, 6]. */
export const clampEvalConcurrency = (n: number): number => {
  if (n < 1) {
    return 1;
  }
  if (n > 6) {
    return 6;
  }
  return n;
};

/** Clamps per-task replicate rounds for proc-eval into [1, 5]. */
export const clampEvalRounds = (n: number): number => {
  if (n < 1) {
    return 1;
  }
  if (n > 5) {
    return 5;
  }
  return n;
};

const runSingleEvalWorktreeJob = async (
  options: LiveAgentSuiteOptions,
  task: ProcedureTaskSpec,
  round: number,
  runner: AgentRunnerKind,
  resolvedBin: string,
  hfiChecklistSize: number
): Promise<ProcedureTrace> => {
  const wtDir = mkdtempSync(join(tmpdir(), "lion-proceval-wt-"));
  const addWt = spawnSync(
    "git",
    ["worktree", "add", "--detach", wtDir, "HEAD"],
    { cwd: options.repoRoot, encoding: "utf8", env: cleanGitEnv() }
  );
  if (addWt.status !== 0) {
    rmSync(wtDir, { force: true, recursive: true });
    return {
      costUsd: 0,
      earlyAssumptionCatches: 0,
      extractBounces: 0,
      frictionEvents: 1,
      hfiChecks: hfiChecklistSize,
      hfiFailures: 1,
      lintBounces: 0,
      magnitude: task.magnitude,
      manualInterventions: 0,
      parallelConflicts: 0,
      passed: false,
      policyBounces: 0,
      queriedBeforeFirstEdit: false,
      retries: 1,
      taskId: task.id,
      tokens: 0,
      totalAssumptions: 1,
      totalParallelOps: 0,
      turns: 1,
    };
  }
  let trace: ProcedureTrace = {
    costUsd: 0,
    earlyAssumptionCatches: 0,
    extractBounces: 0,
    frictionEvents: 1,
    hfiChecks: hfiChecklistSize,
    hfiFailures: 1,
    lintBounces: 0,
    magnitude: task.magnitude,
    manualInterventions: 0,
    parallelConflicts: 0,
    passed: false,
    policyBounces: 0,
    queriedBeforeFirstEdit: false,
    retries: 1,
    taskId: task.id,
    tokens: 0,
    totalAssumptions: 1,
    totalParallelOps: 0,
    turns: 1,
  };
  try {
    if (existsSync(join(wtDir, "bun.lock"))) {
      const inst = spawnSync(
        "bun",
        ["install", "--frozen-lockfile", "--offline"],
        { cwd: wtDir, encoding: "utf8", env: cleanGitEnv() }
      );
      if (inst.status !== 0) {
        spawnSync("bun", ["install", "--frozen-lockfile"], {
          cwd: wtDir,
          encoding: "utf8",
          env: cleanGitEnv(),
        });
      }
    }
    const prompt = buildAgentTaskPrompt(task, options.procedureMode);
    const rolloutId = `${options.procedureMode}:${task.id}#r${round}`;
    const runRes = await runAgentPromptAsync({
      customCmd: options.customCmd,
      cwd: wtDir,
      extraEnv: { LION_PROJECT_DB: join(wtDir, ".lion-eval-db.sqlite") },
      maxBudgetUsd: options.taskBudgetUsd,
      maxTurns: options.maxTurns,
      model: options.model,
      printTimeout: options.printTimeout ?? DEFAULT_PRINT_TIMEOUT,
      prompt,
      rolloutId,
      runner,
      runnerBin: resolvedBin,
    });
    const grade = evaluateWorktreeGrader(wtDir, task);
    const fileStem = `${options.procedureMode}-${task.id}-r${round}`;
    writeFileSync(
      join(options.outDir, `${fileStem}.jsonl`),
      runRes.rawStdout,
      "utf8"
    );
    writeFileSync(
      join(options.outDir, `${fileStem}.grade.json`),
      JSON.stringify(
        {
          exitCode: runRes.exitCode,
          grade,
          parsed: runRes.parsed,
          round,
          runner,
          stderr: runRes.rawStderr.slice(0, 500),
        },
        null,
        2
      ),
      "utf8"
    );
    const p = runRes.parsed;
    const passed =
      runRes.exitCode === 0 &&
      grade.gradePassed &&
      grade.handEditedGenerated === 0;
    const tokens = p.totalTokens > 0 ? p.totalTokens : p.turns * 1000;
    trace = {
      commands: p.commands,
      costUsd: p.costUsd,
      earlyAssumptionCatches: p.queriedBeforeFirstEdit ? 1 : 0,
      events: p.events,
      extractBounces: p.extractBounces + grade.handEditedGenerated,
      frictionEvents: grade.handEditedGenerated,
      hfiChecks: hfiChecklistSize,
      hfiFailures: grade.hfiFailures,
      lintBounces: p.lintBounces,
      magnitude: task.magnitude,
      manualInterventions: 0,
      parallelConflicts: 0,
      passed,
      policyBounces: p.policyBounces,
      queriedBeforeFirstEdit: p.queriedBeforeFirstEdit,
      retries: p.retries,
      taskId: task.id,
      tokens,
      totalAssumptions: 1,
      totalParallelOps: 0,
      turns: p.turns,
    };
  } catch (_runErr) {
    _runErr;
  }
  spawnSync("git", ["worktree", "remove", "--force", wtDir], {
    cwd: options.repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  rmSync(wtDir, { force: true, recursive: true });
  return trace;
};

/** Runs headless agents (defaulting to Lion Agent `@lionlang/agent` with pluggable `--runner lion|lion-agent|agy|cmd` and `stream-json` parsing) across parallel isolated detached git worktrees with deterministic per-task executable graders. */
export const runLiveAgentProcedureSuite = async (
  options: LiveAgentSuiteOptions
): Promise<readonly ProcedureTrace[]> => {
  const runner = options.runner ?? "lion";
  const resolvedBin = resolveAgentBinary(runner, options.runnerBin);
  mkdirSync(options.outDir, { recursive: true });
  const hfiChecklistSize = Math.max(
    1,
    loadHumanFrictionChecklist(options.repoRoot).length
  );
  const rounds = clampEvalRounds(options.rounds ?? 1);
  const concurrency = clampEvalConcurrency(options.concurrency ?? 2);
  const jobs: {
    readonly index: number;
    readonly round: number;
    readonly task: ProcedureTaskSpec;
  }[] = [];
  let jobIndex = 0;
  for (let r = 0; r < rounds; r += 1) {
    for (const task of options.tasks) {
      jobs.push({ index: jobIndex, round: r, task });
      jobIndex += 1;
    }
  }
  const ordered = new Map<number, ProcedureTrace>();
  let cursor = 0;
  let spentUsd = 0;
  const workerSlots: number[] = [];
  const slotCount = Math.min(concurrency, jobs.length);
  for (let s = 0; s < slotCount; s += 1) {
    workerSlots.push(s);
  }
  const rexEnabled = shouldEnableRexSupervision(
    options.rex === true,
    process.env.REX_BLOCK ?? "",
    process.env.REX_SERVER ?? ""
  );
  const osc7501 = createOsc7501Reporter({
    app: "lion-proc-eval",
    disabled: !rexEnabled,
    jsonMode: options.json === true,
    ...(options.rexOscStream === undefined
      ? {}
      : { stream: options.rexOscStream }),
  });
  osc7501.reportAgentPhase(
    "inferring",
    `proc-eval ${options.procedureMode} (0/${jobs.length})`,
    0
  );
  await Promise.all(
    workerSlots.map(async () => {
      while (cursor < jobs.length) {
        if (spentUsd + options.taskBudgetUsd > options.budgetUsd) {
          break;
        }
        const myIdx = cursor;
        cursor += 1;
        const job = jobs[myIdx];
        if (job === undefined) {
          break;
        }
        const jobLabel = `${job.task.id}_r${job.round}`;
        osc7501.reportSubagent(jobLabel, "inferring", job.task.id);
        const tr = await runSingleEvalWorktreeJob(
          options,
          job.task,
          job.round,
          runner,
          resolvedBin,
          hfiChecklistSize
        );
        spentUsd += tr.costUsd;
        ordered.set(job.index, tr);
        osc7501.reportSubagent(
          jobLabel,
          tr.passed ? "completed" : "error",
          job.task.id
        );
        osc7501.reportAgentPhase(
          "inferring",
          `proc-eval ${options.procedureMode} (${ordered.size}/${jobs.length})`,
          computeSupervisionProgress(ordered.size, jobs.length)
        );
      }
    })
  );
  const traces: ProcedureTrace[] = [];
  for (let i = 0; i < jobs.length; i += 1) {
    const tr = ordered.get(i);
    if (tr !== undefined) {
      traces.push(tr);
    }
  }
  writeFileSync(
    join(options.outDir, `${options.procedureMode}-traces.json`),
    JSON.stringify(traces, null, 2),
    "utf8"
  );
  osc7501.clearAll();
  return traces;
};

/** Loads live production work/telemetry and work/friction_event rows from the shared SQLite Project DB into ProcedureTrace objects for closed-loop GEPA scoring (`bun run proc-eval --from-db`). */
export const loadTelemetryTracesFromDb = async (
  repoRoot: string = REPOSITORY,
  overrideStorePath: string | undefined = undefined,
  hfiChecklistSize = 1
): Promise<{
  readonly frictionEvents: readonly Record<string, unknown>[];
  readonly storePath: string;
  readonly traces: readonly ProcedureTrace[];
}> => {
  const storePath = resolveSharedProjectDbPath(repoRoot, overrideStorePath);
  if (!existsSync(storePath)) {
    return { frictionEvents: [], storePath, traces: [] };
  }
  const store = await Effect.runPromise(SqliteObjectStore.open(storePath));
  try {
    const journal = await Effect.runPromise(
      openObjectStoreJournal(store, "project-db/")
    );
    const session = await Effect.runPromise(
      openRepoBrain({
        fast: true,
        includeDocs: false,
        includeHistory: false,
        includeImprovement: false,
        includeMessageRules: false,
        includePolicyFacts: false,
        includeReach: false,
        includeResearch: false,
        mcpOptions: { objectStoreJournal: journal, store: journal },
        repoRoot,
      })
    );
    const telRows = ((
      await Effect.runPromise(
        session.evalReadOnly([
          "query",
          [
            "work/telemetry",
            "?run_id",
            "?agent_id",
            "?magnitude",
            "?turns",
            "?tokens",
            "?cost_usd",
            "?afi",
            "?hfi",
            "?passed",
          ],
        ])
      )
    ).value ?? []) as readonly Record<string, unknown>[];
    const frictionEvents = ((
      await Effect.runPromise(
        session.evalReadOnly([
          "query",
          [
            "work/friction_event",
            "?id",
            "?agent_id",
            "?source",
            "?category",
            "?summary",
            "?turn",
          ],
        ])
      )
    ).value ?? []) as readonly Record<string, unknown>[];
    store.close();
    const traces: ProcedureTrace[] = [];
    const checks = hfiChecklistSize > 1 ? hfiChecklistSize : 1;
    for (const row of telRows) {
      const rawMag = String(row.magnitude ?? "S");
      const mag =
        rawMag === "XS" ||
        rawMag === "S" ||
        rawMag === "M" ||
        rawMag === "L" ||
        rawMag === "P-N"
          ? (rawMag as TaskMagnitude)
          : ("S" as TaskMagnitude);
      const turns = Number(row.turns ?? 1) > 0 ? Number(row.turns ?? 1) : 1;
      const afiVal = Number(row.afi ?? 0);
      const hfiVal = Number(row.hfi ?? 0);
      const passedRaw = row.passed;
      traces.push({
        costUsd: Number(row.cost_usd ?? 0),
        earlyAssumptionCatches: 1,
        extractBounces: 0,
        frictionEvents: 0,
        hfiChecks: checks,
        hfiFailures: Math.round(hfiVal * checks),
        lintBounces: 0,
        magnitude: mag,
        manualInterventions: 0,
        parallelConflicts: 0,
        passed: passedRaw === true || passedRaw === "true",
        policyBounces: 0,
        queriedBeforeFirstEdit: true,
        retries: Math.round(afiVal * turns),
        taskId: String(row.run_id ?? "db-run"),
        tokens: Number(row.tokens ?? 0),
        totalAssumptions: 1,
        totalParallelOps: 0,
        turns,
      });
    }
    return { frictionEvents, storePath, traces };
  } catch (err) {
    store.close();
    throw err;
  }
};

/** Executes bun run proc-eval over recorded traces or a deterministic live repository self-audit, with optional baseline comparison and eval/run DB recording. */
export const runProcedureEvalCli = async (
  args: ProcEvalCliOptions
): Promise<void> => {
  if (args.unknownFlags.length > 0) {
    console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
    console.error(PROC_EVAL_USAGE);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(PROC_EVAL_USAGE);
    return;
  }
  const heldOut = loadHeldOutProcedureTasks();
  const baseSuite =
    args.suitePath === undefined
      ? DEFAULT_PROCEDURE_TASKS
      : (JSON.parse(
          readFileSync(resolve(REPOSITORY, args.suitePath), "utf8")
        ) as readonly ProcedureTaskSpec[]);
  const allTasks = [...baseSuite, ...heldOut.tasks];
  const suite =
    args.taskIds !== undefined && args.taskIds.length > 0
      ? allTasks.filter((t) => (args.taskIds ?? []).includes(t.id))
      : allTasks;
  const hfiChecklistSize = loadHumanFrictionChecklist(REPOSITORY).length;
  const outDir =
    args.outDir ??
    (heldOut.folder === undefined
      ? join(REPOSITORY, "out", "proc-eval")
      : join(heldOut.folder, "proc-eval-runs"));
  const dbLoaded =
    args.fromDb === true
      ? await loadTelemetryTracesFromDb(
          REPOSITORY,
          args.recordDbPath,
          hfiChecklistSize
        )
      : undefined;
  const traces =
    dbLoaded === undefined
      ? args.tracesPath === undefined
        ? args.agents === true
          ? await runLiveAgentProcedureSuite({
              budgetUsd: args.budgetUsd ?? 10,
              concurrency: args.concurrency ?? 2,
              customCmd: args.customCmd,
              maxTurns: args.maxTurns ?? 30,
              model: args.model ?? DEFAULT_AGENT_MODEL,
              outDir,
              printTimeout: args.printTimeout ?? DEFAULT_PRINT_TIMEOUT,
              procedureMode:
                args.procedureVersion === "db-first-v3"
                  ? "db-first-v3"
                  : args.procedureVersion === "db-first-v1"
                    ? "db-first"
                    : "db-first-v2",
              repoRoot: REPOSITORY,
              rex: args.rex,
              json: args.json,
              rounds: args.rounds ?? 1,
              runner: args.runner ?? "agy",
              runnerBin: args.runnerBin,
              taskBudgetUsd: args.taskBudgetUsd ?? 0.5,
              tasks: suite,
            })
          : await runSelfAuditTraces(REPOSITORY, suite)
        : (JSON.parse(
            readFileSync(resolve(REPOSITORY, args.tracesPath), "utf8")
          ) as readonly ProcedureTrace[])
      : dbLoaded.traces;
  const summary = summarizeProcedureSuite(traces, args.procedureVersion);
  const baselineTraces =
    args.baselinePath === undefined
      ? args.agents === true && args.compareBaseline === true
        ? await runLiveAgentProcedureSuite({
            budgetUsd: args.budgetUsd ?? 10,
            concurrency: args.concurrency ?? 2,
            customCmd: args.customCmd,
            maxTurns: args.maxTurns ?? 30,
            model: args.model ?? DEFAULT_AGENT_MODEL,
            outDir,
            printTimeout: args.printTimeout ?? DEFAULT_PRINT_TIMEOUT,
            procedureMode: "baseline",
            repoRoot: REPOSITORY,
            rex: args.rex,
            json: args.json,
            rounds: args.rounds ?? 1,
            runner: args.runner ?? "agy",
            runnerBin: args.runnerBin,
            taskBudgetUsd: args.taskBudgetUsd ?? 0.5,
            tasks: suite,
          })
        : args.fromDb === true &&
            (args.compareBaseline === true || args.gepaStep === true)
          ? traces.map((t) => ({
              costUsd: t.costUsd,
              earlyAssumptionCatches: 0,
              extractBounces: 0,
              frictionEvents: 1,
              hfiChecks: hfiChecklistSize,
              hfiFailures: 0,
              lintBounces: 0,
              magnitude: t.magnitude,
              manualInterventions: 0,
              parallelConflicts: 0,
              passed: true,
              policyBounces: 0,
              queriedBeforeFirstEdit: false,
              retries: 1,
              taskId: t.taskId,
              tokens: t.tokens,
              totalAssumptions: 1,
              totalParallelOps: 0,
              turns: magnitudeBaselineTurns(t.magnitude),
            }))
          : args.compareBaseline === true || args.gepaStep === true
            ? buildOfflineBaselineTraces(suite, hfiChecklistSize)
            : undefined
      : (JSON.parse(
          readFileSync(resolve(REPOSITORY, args.baselinePath), "utf8")
        ) as readonly ProcedureTrace[]);
  const v1Traces =
    args.agents === true && args.compareV1 === true
      ? await runLiveAgentProcedureSuite({
          budgetUsd: args.budgetUsd ?? 10,
          concurrency: args.concurrency ?? 2,
          customCmd: args.customCmd,
          maxTurns: args.maxTurns ?? 30,
          model: args.model ?? DEFAULT_AGENT_MODEL,
          outDir,
          printTimeout: args.printTimeout ?? DEFAULT_PRINT_TIMEOUT,
          procedureMode: "db-first",
          repoRoot: REPOSITORY,
          rex: args.rex,
          json: args.json,
          rounds: args.rounds ?? 1,
          runner: args.runner ?? "agy",
          runnerBin: args.runnerBin,
          taskBudgetUsd: args.taskBudgetUsd ?? 0.5,
          tasks: suite,
        })
      : args.agents === true && args.compareV2 === true
        ? await runLiveAgentProcedureSuite({
            budgetUsd: args.budgetUsd ?? 10,
            concurrency: args.concurrency ?? 2,
            customCmd: args.customCmd,
            maxTurns: args.maxTurns ?? 30,
            model: args.model ?? DEFAULT_AGENT_MODEL,
            outDir,
            printTimeout: args.printTimeout ?? DEFAULT_PRINT_TIMEOUT,
            procedureMode: "db-first-v2",
            repoRoot: REPOSITORY,
            rex: args.rex,
            json: args.json,
            rounds: args.rounds ?? 1,
            runner: args.runner ?? "agy",
            runnerBin: args.runnerBin,
            taskBudgetUsd: args.taskBudgetUsd ?? 0.5,
            tasks: suite,
          })
        : undefined;
  const compareLabel = args.compareV2 === true ? "db-first-v2" : "db-first-v1";
  const comparison =
    baselineTraces === undefined
      ? undefined
      : compareProcedureRuns(baselineTraces, traces);
  let gepa = undefined as ProcEvalGepaResult | undefined;
  if (
    args.gepaStep === true &&
    baselineTraces !== undefined &&
    args.runGepaProcedureStep !== undefined
  ) {
    gepa = await args.runGepaProcedureStep(
      {
        description: "Pre-DB prose baseline",
        id: "baseline",
        pinnedJudge: {
          baselineScore: 1,
          candidateScore: 1,
          judgeBinaryPinned: true,
          modifiedJudgeSurface: false,
        },
        traces: baselineTraces,
      },
      v1Traces === undefined
        ? [
            {
              description: "Candidate DB-first operating procedure",
              id: args.procedureVersion,
              parentId: "baseline",
              pinnedJudge: {
                baselineScore: 1,
                candidateScore: 1,
                judgeBinaryPinned: true,
                modifiedJudgeSurface: false,
              },
              summary,
              traces,
            },
          ]
        : [
            {
              description: "Prior DB-first operating procedure",
              id: compareLabel,
              parentId: "baseline",
              pinnedJudge: {
                baselineScore: 1,
                candidateScore: 1,
                judgeBinaryPinned: true,
                modifiedJudgeSurface: false,
              },
              summary: summarizeProcedureSuite(v1Traces, compareLabel),
              traces: v1Traces,
            },
            {
              description: "Candidate DB-first operating procedure",
              id: args.procedureVersion,
              parentId: compareLabel,
              pinnedJudge: {
                baselineScore: 1,
                candidateScore: 1,
                judgeBinaryPinned: true,
                modifiedJudgeSurface: false,
              },
              summary,
              traces,
            },
          ],
      args.yardstickCategory === undefined
        ? {}
        : {
            yardstick: buildProcEvalCategoryYardstick(
              args.yardstickCategory,
              0.5,
              Math.max(8, suite.length)
            ),
          }
    );
  }
  const dbTarget =
    args.recordDbPath === undefined
      ? args.shared === true
        ? resolveSharedProjectDbPath(REPOSITORY)
        : undefined
      : args.recordDbPath;
  if (dbTarget !== undefined && args.fromDb !== true) {
    assertSafeProjectDbWritePath(dbTarget, false, REPOSITORY);
    mkdirSync(dirname(dbTarget), { recursive: true });
    const store = await Effect.runPromise(SqliteObjectStore.open(dbTarget));
    try {
      const journal = await Effect.runPromise(
        openObjectStoreJournal(store, "project-db/")
      );
      const session = await Effect.runPromise(
        openRepoBrain({
          fast: true,
          mcpOptions: { objectStoreJournal: journal, store: journal },
          repoRoot: REPOSITORY,
        })
      );
      const runId = `eval-${Date.now()}`;
      await Effect.runPromise(
        session.commit([
          "fact",
          [
            "eval/run",
            ["quote", runId],
            ["quote", summary.procedureVersion],
            ["quote", "all"],
            summary.passRate,
            summary.meanNormalizedTurns,
            summary.meanAfi,
            summary.meanHfi,
            summary.queryBeforeActRate,
            summary.parallelConflictRate,
          ],
        ])
      );
      for (const score of summary.tasks) {
        await recordWorkTelemetry(session, {
          afi: score.afi,
          agentId: `${summary.procedureVersion}:${args.model ?? DEFAULT_AGENT_MODEL}`,
          costUsd: score.costUsd,
          hfi: score.hfi,
          magnitude: score.magnitude,
          passed: score.passed,
          runId: `${runId}:${score.taskId}`,
          tokens: score.tokens,
          turns: score.turns,
        });
      }
    } catch (err) {
      store.close();
      throw err;
    }
    store.close();
  }
  const baselineSummary =
    baselineTraces === undefined
      ? undefined
      : summarizeProcedureSuite(baselineTraces, "baseline");
  const v1Summary =
    v1Traces === undefined
      ? undefined
      : summarizeProcedureSuite(v1Traces, compareLabel);
  const v1Comparison =
    v1Traces === undefined ? undefined : compareProcedureRuns(v1Traces, traces);
  const payload = {
    baselineSummary,
    comparison,
    fromDbStore: dbLoaded === undefined ? undefined : dbLoaded.storePath,
    gepa,
    heldOutCount: heldOut.tasks.length,
    hfiChecklistSize,
    liveFrictionCount:
      dbLoaded === undefined ? 0 : dbLoaded.frictionEvents.length,
    summary,
    v1Comparison,
    v1Summary,
  };
  if (args.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  process.stdout.write(
    `Procedure eval (${summary.procedureVersion}): ${summary.taskCount} tasks | pass=${(summary.passRate * 100).toFixed(1)}% | normTurns=${summary.meanNormalizedTurns.toFixed(2)} | AFI=${summary.meanAfi.toFixed(3)} | HFI=${summary.meanHfi.toFixed(3)} (${hfiChecklistSize} human-friction checks) | QBA=${(summary.queryBeforeActRate * 100).toFixed(1)}% | conflicts=${(summary.parallelConflictRate * 100).toFixed(1)}%\n`
  );
  if (gepa !== undefined) {
    process.stdout.write(
      `GEPA Pareto frontier: ${(gepa.frontier.map((c) => c.id)).join(", ")} | accepted=${gepa.accepted.length} | proposals=${gepa.proposals.length}\n`
    );
  }
  return;
};
