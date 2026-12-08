#!/usr/bin/env bun
/**
 * Live host audit for research run `user-intent-trace-audit`:
 * Measures exact divergence and alignment between the user's grounded
 * Antigravity intent model (66 Lion primary conversations / 733 user turns)
 * and the live repository at HEAD.
 *
 * Run from repo root:
 *   bun research/probes/user-intent-trace-audit/run.mjs [--snapshot lion-host-uit-20261208.txt]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const CORE_PROOF_SOLVER_RE =
  /(?:proof|smt|sat|dpll|euf|bmc|pdr|ltl|induction|calc|envelope|certificate|invariant-cert|polynomial|sos|symbolic|solver)/;
const SPEC_SET_PROP_RE = /"set-(?:prop|index)!"/g;
const LEGACY_CEILINGS_BLOCK_RE =
  /LEGACY_TOOLING_FILE_CEILINGS[^=]*=\s*(\{[\s\S]*?\});/;
const CEILING_ENTRY_RE = /":\s*\d+/g;
const EXTRACT_TASK_ID_RE = /extractTaskIdFromMergeItem[\s\S]{0,600}/;
const HOT_RELOAD_CRASH_RE =
  /exitCode[\s\S]{0,400}ensureFreshBuiltPackagesForHotReload/;

const repoRoot = process.cwd();
const header = probeHeader(repoRoot);

const walkTs = (dir, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (
        ent.name === "node_modules" ||
        ent.name === "dist" ||
        ent.name === "tests" ||
        ent.name === "__tests__"
      ) {
        continue;
      }
      walkTs(full, out);
    } else if (
      (ent.name.endsWith(".ts") || ent.name.endsWith(".tsx")) &&
      !ent.name.endsWith(".test.ts") &&
      !ent.name.endsWith(".test.tsx") &&
      !ent.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
  return out;
};

const walkJson = (dir, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      walkJson(full, out);
    } else if (ent.name.endsWith(".json")) {
      out.push(full);
    }
  }
  return out;
};

// 1. Backwards-compatibility & grandfathered legacy debt
const unusedExportsDoc = JSON.parse(
  readFileSync(
    join(repoRoot, "policy/invariants/unused-kernel-exports.json"),
    "utf8"
  )
);
let grandfatheredUnusedKernelExports = 0;
for (const form of unusedExportsDoc) {
  if (Array.isArray(form) && form[0] === "fact") {
    for (const atom of form.slice(1)) {
      if (
        Array.isArray(atom) &&
        atom[0] === "grandfathered_unused_kernel_export"
      ) {
        grandfatheredUnusedKernelExports += 1;
      }
    }
  }
}

const ceilingsRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/policy/tooling-file-size-ceiling.ts"),
  "utf8"
);
const legacyToolingCeilingsBlock =
  ceilingsRaw.match(LEGACY_CEILINGS_BLOCK_RE)?.[1] ?? "";
const legacyToolingCeilingsCount = (
  legacyToolingCeilingsBlock.match(CEILING_ENTRY_RE) ?? []
).length;

const frictionJsonPath = join(repoRoot, "policy/friction.json");
const frictionJsonRaw = existsSync(frictionJsonPath)
  ? readFileSync(frictionJsonPath, "utf8")
  : "";
const frictionJsonLines = frictionJsonRaw
  ? frictionJsonRaw.split("\n").length
  : 0;
let frictionJsonLegacyLessons = 0;
if (frictionJsonRaw) {
  const frictionDoc = JSON.parse(frictionJsonRaw);
  for (const form of frictionDoc) {
    if (Array.isArray(form) && form[0] === "fact") {
      for (const atom of form.slice(1)) {
        if (Array.isArray(atom) && atom[0] === "friction_lesson") {
          frictionJsonLegacyLessons += 1;
        }
      }
    }
  }
}
const frictionPerFileCount = readdirSync(
  join(repoRoot, "policy/friction")
).filter((f) => f.endsWith(".json")).length;

const replayRaw = readFileSync(
  join(repoRoot, "skills/lion-research/scripts/replay.mjs"),
  "utf8"
);
const hasLegacyUtcShims = replayRaw.includes("LEGACY_UTC_SHIMS");
let legacyUtcStepCallers = 0;
for (const sf of readdirSync(join(repoRoot, "research/steps"))) {
  if (!sf.endsWith(".json")) {
    continue;
  }
  const s = readFileSync(join(repoRoot, "research/steps", sf), "utf8");
  if (s.includes("date/utc") || s.includes("time/utc-legacy")) {
    legacyUtcStepCallers += 1;
  }
}

const opsEntryRaw = readFileSync(
  join(repoRoot, "packages/metrics/ops.ts"),
  "utf8"
);
const legacyOpsDeadFlags = ["with-roadmap", "autonomy"].filter((f) =>
  opsEntryRaw.includes(`"${f}"`)
);
const workerEntryRaw = readFileSync(
  join(repoRoot, "packages/metrics/worker.ts"),
  "utf8"
);
const redundantWorkerPositiveFlags = [
  "auto-push",
  "drain-merge-queue",
  "strict-procedure",
].filter((f) => workerEntryRaw.includes(`"${f}"`));

let specSetPropOrIndexUsages = 0;
for (const sp of walkJson(join(repoRoot, "specs"))) {
  const raw = readFileSync(sp, "utf8");
  specSetPropOrIndexUsages += (raw.match(SPEC_SET_PROP_RE) ?? []).length;
}

// 2. Legacy Claude runner paths
const agentRunnerRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/agent-runner.ts"),
  "utf8"
);
const agentRunnerAcceptsClaude =
  agentRunnerRaw.includes('=== "claude"') ||
  agentRunnerRaw.includes('"claude"');
const procEvalSpecRaw = readFileSync(
  join(repoRoot, "specs/metrics/proc-eval-engine.lion.json"),
  "utf8"
);
const procEvalAdvertisesClaude = procEvalSpecRaw.includes("agy|claude|cmd");

// 3. Autonomy loop self-healing & QA video capture
const inboxTracked = (() => {
  try {
    const out = execFileSync("git", ["ls-files", "research/inbox.json"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    return out === "research/inbox.json";
  } catch {
    return false;
  }
})();
const researchRunnerRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/research-runner.ts"),
  "utf8"
);
const runnerWritesInbox = researchRunnerRaw.includes("inbox.json");
const qaCaptureRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/qa-video-capture.ts"),
  "utf8"
);
const qaVideoUsesFileUrl = qaCaptureRaw.includes("file://${");
const workQueueRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/work-queue.ts"),
  "utf8"
);
const extractTaskIdFn = workQueueRaw.match(EXTRACT_TASK_ID_RE)?.[0] ?? "";
const extractTaskIdStripsMqAuto = extractTaskIdFn.includes("mq-auto-");
const hotReloadRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/hot-reload.ts"),
  "utf8"
);
const hotReloadRebuildsOnCrash =
  hotReloadRaw.includes("ensureFreshBuiltPackagesForHotReload") &&
  HOT_RELOAD_CRASH_RE.test(hotReloadRaw);

// 4. Command surface & Mission Control UI buttons
const rootPkg = JSON.parse(
  readFileSync(join(repoRoot, "package.json"), "utf8")
);
const rootScriptsCount = Object.keys(rootPkg.scripts ?? {}).length;
const opsAppRaw = readFileSync(
  join(repoRoot, "packages/metrics/ops/app.lion.json"),
  "utf8"
);
const opsApp = JSON.parse(opsAppRaw);
let totalOpsButtons = 0;
const manualHitlActionTypes = new Set([
  "approve-proposal",
  "reject-proposal",
  "approve-child",
  "deny-child",
  "approve-brief",
]);
const foundHitlButtons = new Set();
const walkUi = (node) => {
  if (Array.isArray(node)) {
    if (node[0] === "ui/button" && node[1] && typeof node[1] === "object") {
      totalOpsButtons += 1;
      const t = node[1]?.action?.type;
      const tName =
        Array.isArray(t) && t[0] === "quote" ? String(t[1]) : String(t ?? "");
      if (manualHitlActionTypes.has(tName)) {
        foundHitlButtons.add(tName);
      }
    }
    for (const child of node) {
      walkUi(child);
    }
  } else if (node && typeof node === "object") {
    for (const v of Object.values(node)) {
      walkUi(v);
    }
  }
};
walkUi(opsApp);

// 5. Autonomous trace-memory distillation loop
const zeroClickRaw = readFileSync(
  join(repoRoot, "packages/metrics/src/ops-zero-click-autonomy.ts"),
  "utf8"
);
const zeroClickHasTraceDistill =
  zeroClickRaw.includes("antigravity") ||
  zeroClickRaw.includes("distillTrace") ||
  zeroClickRaw.includes("trace-memory");

// 6. Live capability-atlas.json & research roadmap freshness
const atlasRaw = readFileSync(
  join(repoRoot, "packages/examples/capability-atlas.json"),
  "utf8"
);
const actualBlogPosts = readdirSync(join(repoRoot, "docs-model/blog")).filter(
  (f) => f.endsWith(".json")
).length;
const actualHistoryNotes = readdirSync(join(repoRoot, "history/notes")).filter(
  (f) => f.endsWith(".json")
).length;
const actualResearchRuns = readdirSync(join(repoRoot, "research/runs")).length;
const atlasClaims11Blogs = atlasRaw.includes("11 blog posts");
const atlasClaims457Notes = atlasRaw.includes("457 history notes");
const atlasClaimsHitlCharter = atlasRaw.includes("branch_isolated_hitl");
const atlasClaimsClaudeWorkers = atlasRaw.includes("agy/claude/cmd workers");

// 7. Monorepo spec extraction & core proof/solver fragmentation
const pkgs = readdirSync(join(repoRoot, "packages")).sort();
let totalProdTs = 0;
let totalGenTs = 0;
let totalHostTs = 0;
let totalHostLines = 0;
const hostMonolithsOver1k = [];
let coreProdTs = 0;
let coreGenTs = 0;
let coreTotalLines = 0;
let coreHostLines = 0;
for (const pkg of pkgs) {
  const pkgDir = join(repoRoot, "packages", pkg);
  const files = walkTs(pkgDir);
  for (const f of files) {
    const raw = readFileSync(f, "utf8");
    const lines = raw.split("\n").length;
    const isGen = raw.startsWith("// Generated from specs/");
    totalProdTs += 1;
    if (isGen) {
      totalGenTs += 1;
    } else {
      totalHostTs += 1;
      totalHostLines += lines;
      if (lines > 1000) {
        hostMonolithsOver1k.push(`${relative(repoRoot, f)}(${lines})`);
      }
    }
    if (pkg === "core") {
      coreProdTs += 1;
      coreTotalLines += lines;
      if (isGen) {
        coreGenTs += 1;
      } else {
        coreHostLines += lines;
      }
    }
  }
}
const specGenPct = Number(((totalGenTs / totalProdTs) * 100).toFixed(2));
const coreLogicFiles = readdirSync(
  join(repoRoot, "packages/core/src/logic")
).filter((f) => f.endsWith(".ts"));
const coreProofSolverFilesCount = coreLogicFiles.filter((f) =>
  CORE_PROOF_SOLVER_RE.test(f)
).length;

// 8. Verified aligned baselines
const charter = JSON.parse(
  readFileSync(join(repoRoot, "research/charter.json"), "utf8")
);
const charterAlignedAutoLandNoUsd =
  charter.mode === "branch_isolated_auto_land" &&
  charter.allowAutoMergeToMain === true &&
  charter.autoPromoteToQueue === true &&
  !JSON.stringify(charter).includes("maxCents");

const indexHtml = readFileSync(join(repoRoot, "docs/index.html"), "utf8");
const landingPageAligned =
  indexHtml.includes("Updates") &&
  indexHtml.includes("npx skills add") &&
  !indexHtml.includes("Fold Map");

const opsMaxParallelAligned = opsEntryRaw.includes(
  "MAX_AUTO_WORKER_CONCURRENCY"
);
const coreIncompleteAligned = existsSync(
  join(repoRoot, "packages/core/src/evaluation/incomplete.ts")
);
const rexWave5Aligned =
  existsSync(join(repoRoot, "packages/rex/src/pty-stream-kernel.ts")) &&
  existsSync(join(repoRoot, "packages/rex/src/federation-kernel.ts"));
const biomeExcludesJson = readFileSync(
  join(repoRoot, "biome.jsonc"),
  "utf8"
).includes("**/*.json");

const allAlignedBaseline =
  charterAlignedAutoLandNoUsd &&
  landingPageAligned &&
  opsMaxParallelAligned &&
  coreIncompleteAligned &&
  rexWave5Aligned &&
  biomeExcludesJson;

const lines = [
  `Lion user-intent-trace-audit live host audit with ${header.line}.`,
  "",
  "== 1. Backwards-Compatibility & Legacy Debt Audit",
  `grandfathered_unused_kernel_exports: ${grandfatheredUnusedKernelExports}`,
  `legacy_tooling_file_ceilings: ${legacyToolingCeilingsCount}`,
  `legacy_friction_json_lines: ${frictionJsonLines}`,
  `legacy_friction_json_lessons: ${frictionJsonLegacyLessons}`,
  `modular_friction_files: ${frictionPerFileCount}`,
  `replay_has_legacy_utc_shims: ${hasLegacyUtcShims}`,
  `legacy_utc_step_callers: ${legacyUtcStepCallers}`,
  `ops_dead_legacy_flags_count: ${legacyOpsDeadFlags.length}`,
  `ops_dead_legacy_flags: ${legacyOpsDeadFlags.join(", ")}`,
  `worker_redundant_positive_flags_count: ${redundantWorkerPositiveFlags.length}`,
  `worker_redundant_positive_flags: ${redundantWorkerPositiveFlags.join(", ")}`,
  `spec_legacy_set_prop_or_index_usages: ${specSetPropOrIndexUsages}`,
  `zero_compat_legacy_eliminated: ${
    grandfatheredUnusedKernelExports === 0 &&
    legacyToolingCeilingsCount === 0 &&
    frictionJsonLegacyLessons === 0 &&
    !hasLegacyUtcShims &&
    legacyOpsDeadFlags.length === 0 &&
    redundantWorkerPositiveFlags.length === 0 &&
    specSetPropOrIndexUsages === 0
  }`,
  "",
  "== 2. Legacy Claude Runner Acceptance Audit",
  `agent_runner_accepts_legacy_claude: ${agentRunnerAcceptsClaude}`,
  `proc_eval_advertises_claude: ${procEvalAdvertisesClaude}`,
  `strict_lion_agent_and_agy_only_runner: ${!(agentRunnerAcceptsClaude || procEvalAdvertisesClaude)}`,
  "",
  "== 3. Autonomy Loop Self-Healing & QA Video Capture Audit",
  `research_inbox_git_tracked: ${inboxTracked}`,
  `research_runner_mutates_inbox: ${runnerWritesInbox}`,
  `qa_video_capture_uses_file_url: ${qaVideoUsesFileUrl}`,
  `extract_task_id_strips_mq_auto: ${extractTaskIdStripsMqAuto}`,
  `hot_reload_rebuilds_dist_on_crash: ${hotReloadRebuildsOnCrash}`,
  `autonomy_loop_fully_self_healing: ${
    !((inboxTracked && runnerWritesInbox) || qaVideoUsesFileUrl) &&
    extractTaskIdStripsMqAuto &&
    hotReloadRebuildsOnCrash
  }`,
  "",
  "== 4. Command Surface & Mission Control Zero-HITL UI Audit",
  `root_package_json_scripts: ${rootScriptsCount}`,
  `ops_ui_total_buttons: ${totalOpsButtons}`,
  `ops_ui_manual_hitl_approval_buttons_count: ${foundHitlButtons.size}`,
  `ops_ui_manual_hitl_approval_buttons: ${[...foundHitlButtons].sort().join(", ")}`,
  `parsimonious_cli_and_zero_hitl_ops_ui: ${rootScriptsCount <= 25 && foundHitlButtons.size === 0}`,
  "",
  "== 5. Autonomous Trace-Memory Distillation Audit",
  `zero_click_autonomy_has_trace_distill: ${zeroClickHasTraceDistill}`,
  "",
  "== 6. Capability Atlas & Research Roadmap Truthfulness Audit",
  `actual_blog_posts: ${actualBlogPosts}`,
  `actual_history_notes: ${actualHistoryNotes}`,
  `actual_research_runs: ${actualResearchRuns}`,
  `atlas_claims_stale_11_blogs: ${atlasClaims11Blogs}`,
  `atlas_claims_stale_457_notes: ${atlasClaims457Notes}`,
  `atlas_claims_stale_hitl_charter: ${atlasClaimsHitlCharter}`,
  `atlas_claims_stale_claude_workers: ${atlasClaimsClaudeWorkers}`,
  `live_atlas_and_roadmap_truthful: ${!(atlasClaims11Blogs || atlasClaims457Notes || atlasClaimsHitlCharter || atlasClaimsClaudeWorkers)}`,
  "",
  "== 7. Core Solver Fragmentation & Monorepo Spec Extraction Audit",
  `total_prod_ts_files: ${totalProdTs}`,
  `total_generated_ts_files: ${totalGenTs}`,
  `total_host_ts_files: ${totalHostTs}`,
  `monorepo_spec_extraction_pct: ${specGenPct}`,
  `total_host_ts_lines: ${totalHostLines}`,
  `host_monoliths_over_1000_loc_count: ${hostMonolithsOver1k.length}`,
  `host_monoliths_over_1000_loc: ${hostMonolithsOver1k.sort().join(", ")}`,
  `core_prod_ts_files: ${coreProdTs}`,
  `core_generated_ts_files: ${coreGenTs}`,
  `core_total_lines: ${coreTotalLines}`,
  `core_host_lines: ${coreHostLines}`,
  `core_proof_solver_files_count: ${coreProofSolverFilesCount}`,
  `core_solver_unified_and_monoliths_extracted: ${coreProofSolverFilesCount <= 12 && hostMonolithsOver1k.length === 0}`,
  "",
  "== 8. Verified Aligned User-Intent Baseline",
  `charter_auto_land_zero_usd_caps: ${charterAlignedAutoLandNoUsd}`,
  `landing_page_plain_english_and_updates_nav: ${landingPageAligned}`,
  `ops_max_parallel_defaults: ${opsMaxParallelAligned}`,
  `core_typed_holes_present: ${coreIncompleteAligned}`,
  `rex_wave5_binary_pty_and_federation_present: ${rexWave5Aligned}`,
  `biome_excludes_json: ${biomeExcludesJson}`,
  `aligned_user_intent_baseline_present: ${allAlignedBaseline}`,
];

emitOrSnapshot(
  repoRoot,
  "research/sources/lion-host-uit-20261208.txt",
  `${lines.join("\n")}\n`
);
