// Live host audit of Lion's evaluation loops, statistical tests, evolutionary
// search, worker fleet, and merge queue against DuoDiscover's mechanisms.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: REPO,
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(readText("packages/core/package.json")).version;

// 1. Measure real recorded true-evaluation durations in improvement/seen/*.txt
const seenDir = join(REPO, "improvement/seen");
const seenFiles = existsSync(seenDir)
  ? readdirSync(seenDir)
      .filter((f) => f.endsWith(".txt"))
      .sort()
  : [];

const RAN_RE = /^ran ([a-z0-9-]+): .*, exit (\S+), (\d+) s$/;
const maxDurationByCheck = new Map();
let totalRanRecords = 0;

for (const file of seenFiles) {
  const text = readFileSync(join(seenDir, file), "utf8");
  for (const line of text.split("\n")) {
    const m = RAN_RE.exec(line.trim());
    if (m) {
      totalRanRecords += 1;
      const name = m[1];
      const sec = Number(m[3]);
      const prev = maxDurationByCheck.get(name) ?? -1;
      if (sec > prev) {
        maxDurationByCheck.set(name, sec);
      }
    }
  }
}

const maxAffectedCheckSec = maxDurationByCheck.get("check") ?? 0;
const maxTestsSec = maxDurationByCheck.get("tests") ?? 0;
const maxRecordSec = maxDurationByCheck.get("record") ?? 0;
const maxScaleSec = maxDurationByCheck.get("scale") ?? 0;
const maxPairsSec = maxDurationByCheck.get("pairs") ?? 0;
const maxStaleSec = maxDurationByCheck.get("stale") ?? 0;
const compositeEvalFloorSec =
  maxAffectedCheckSec +
  maxTestsSec +
  maxRecordSec +
  maxScaleSec +
  maxPairsSec +
  maxStaleSec;

// 2. Inspect benchmarks, stats, eval-gates, evolution, meta-optimize, worker-cli, compute-slots
const benchmarksSrc = readText("packages/metrics/src/benchmarks.ts");
const harnessStatsSrc = readText("packages/metrics/src/harness-stats.ts");
const evalGatesSrc = readText("packages/metrics/src/eval-gates.ts");
const evolutionSrc = readText("packages/metrics/src/evolution-search.ts");
const gepaSrc = readText("packages/metrics/src/gepa-procedure.ts");
const metaOptSrc = readText("packages/agent/src/meta-optimize.ts");
const workerCliSrc = readText("packages/metrics/src/worker-cli.ts");
const workQueueSrc = readText("packages/metrics/src/work-queue.ts");
const mergeQueueSrc = readText("packages/metrics/src/merge-queue.ts");
const computeSlotsSrc = readText("packages/metrics/src/compute-slots.ts");
const affectedSrc = readText("packages/metrics/src/affected.ts");

const benchNames = [...benchmarksSrc.matchAll(/"name":\s*"([^"]+)"/g)].map(
  (m) => m[1]
);
const benchRunsMatch = benchmarksSrc.match(/const RUNS = (\d+);/);
const benchRunsCount = benchRunsMatch ? Number(benchRunsMatch[1]) : 0;
const benchUsesMinOverRuns = benchmarksSrc.includes(
  "Math.min((best ?? time), time)"
);
const benchUsesStudentTLcb = /student|lcb|lowerConfidence|sigmaHat/i.test(
  benchmarksSrc
);

const hasKendallTau = /kendall/i.test(harnessStatsSrc);
const hasSpearmanRank = /spearman/i.test(harnessStatsSrc);
const hasNoiseResolvedPairs =
  /sigma_hat|sigmaHat|resolvedPairs|noiseFloor/i.test(
    `${harnessStatsSrc}\n${evalGatesSrc}`
  );
const hasContinuousDriftInvalidation =
  /invalidat.*yardstick|yardstick.*drift|rankDrift/i.test(
    `${harnessStatsSrc}\n${evalGatesSrc}\n${gepaSrc}\n${metaOptSrc}`
  );
const hasPreflightEvalKeyAndSanity =
  evalGatesSrc.includes("export const evalKey") &&
  evalGatesSrc.includes("export const checkEvaluatorSanity");

const hasYardstickCoDiscovery = /yardstick|amdahl|targetShare/i.test(
  `${evolutionSrc}\n${metaOptSrc}\n${gepaSrc}\n${workerCliSrc}`
);
const hasPinnedJudgeIsolation = gepaSrc.includes(
  "export const pinnedJudgeAllowsPromotion"
);
const hasMeteredEvolution = evolutionSrc.includes("ExecutionLimits");
const hasCowHeldOutMetaOpt =
  metaOptSrc.includes("validateCandidateHelpers") &&
  metaOptSrc.includes("forkSubagent");

const hasWorktreeFleetAndLeases =
  workerCliSrc.includes("runGitSpeculativeMergeCycle") &&
  workQueueSrc.includes("export const nextLeaseEpoch") &&
  mergeQueueSrc.includes("export const selectDisjointBatch") &&
  mergeQueueSrc.includes("export const bisectBatch");
const hasBottomUpOrchestratorActions =
  /briefWorker|transferConfirmed|combineConfirmed|terminateStalled/i.test(
    `${workerCliSrc}\n${workQueueSrc}`
  );
const hasProgressWeightedComputeSlots =
  /progressWeight|allocateByProgress|yardstickPriority/i.test(computeSlotsSrc);
const hasStaticAffectedProxy = affectedSrc.length > 0;

const CORE_FLEET_OR_LLM_RE = /yardstick|orchestrat|worktree|llm-agent/i;

// Check @lionlang/core for any prohibited LLM/fleet/shell orchestration
const coreFiles = readdirSync(join(REPO, "packages/core/src"), {
  recursive: true,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const coreFleetOrLlmFiles = coreFiles.filter((f) =>
  CORE_FLEET_OR_LLM_RE.test(f)
);

const lines = [
  `# Lion DuoDiscover host audit (commit ${head}, @lionlang/core ${coreVersion})`,
  "",
  "1. LIVE EVALUATION COST & BOTTLENECK SURFACE (improvement/seen/*.txt)",
  `improvement_seen_txt_files=${seenFiles.length}`,
  `improvement_ran_records=${totalRanRecords}`,
  `max_affected_check_s=${maxAffectedCheckSec}`,
  `max_tests_s=${maxTestsSec}`,
  `max_history_check_s=${maxRecordSec}`,
  `max_scale_s=${maxScaleSec}`,
  `max_pairs_s=${maxPairsSec}`,
  `max_stale_s=${maxStaleSec}`,
  `composite_six_check_eval_s=${compositeEvalFloorSec}`,
  `benchmarks_count=${benchNames.length}`,
  `benchmarks_runs_per_case=${benchRunsCount}`,
  `benchmarks_uses_min_over_runs=${benchUsesMinOverRuns}`,
  `benchmarks_uses_student_t_lcb=${benchUsesStudentTLcb}`,
  "",
  "2. FIDELITY TESTING & RANK CORRELATION AUDIT",
  `harness_stats_has_kendall_tau=${hasKendallTau}`,
  `harness_stats_has_spearman_rank=${hasSpearmanRank}`,
  `eval_has_noise_resolved_pair_filter=${hasNoiseResolvedPairs}`,
  `eval_has_continuous_drift_invalidation=${hasContinuousDriftInvalidation}`,
  `eval_gates_has_preflight_eval_key_and_sanity=${hasPreflightEvalKeyAndSanity}`,
  "",
  "3. CO-DISCOVERY, SANDBOX & ORCHESTRATION AUDIT",
  `has_per_target_yardstick_codiscovery=${hasYardstickCoDiscovery}`,
  `has_pinned_judge_isolation=${hasPinnedJudgeIsolation}`,
  `has_metered_island_evolution=${hasMeteredEvolution}`,
  `has_cow_fork_heldout_meta_optimize=${hasCowHeldOutMetaOpt}`,
  `has_fenced_worktree_fleet_and_aimd_merge_queue=${hasWorktreeFleetAndLeases}`,
  `has_bottom_up_orchestrator_brief_transfer_combine=${hasBottomUpOrchestratorActions}`,
  `has_progress_weighted_compute_slots=${hasProgressWeightedComputeSlots}`,
  `has_static_affected_test_proxy=${hasStaticAffectedProxy}`,
  `core_non_test_ts_files=${coreFiles.length}`,
  `core_yardstick_or_fleet_files=${coreFleetOrLlmFiles.length}`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-duo-20261205.txt",
  `${lines.join("\n")}\n`
);
