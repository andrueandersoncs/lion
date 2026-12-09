// Live host audit of Lion's evaluation, sandbox, continuation, CALM effect-tier,
// static lint, and spec surfaces against ghostdogpr/purelogic.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const { commit: head, coreVersion } = probeHeader(REPO);

const SPECIAL_FORM_LITERAL_RE = /^\s+"([a-z0-9!=_-]+)",$/gm;
const LINT_FOUND_KEY_RE = /readonly\s+[a-zA-Z]+:/g;
const LINEAR_OPS_ARRAY_RE =
  /export const LINEAR_EFFECT_OPS:\s*readonly string\[\]\s*=\s*\[([^\]]+)\]/;
const MARKOV_OPS_ARRAY_RE =
  /export const MARKOV_EFFECT_OPS:\s*readonly string\[\]\s*=\s*\[([^\]]+)\]/;
const STRING_LITERAL_RE = /"([^"]+)"/g;
const DEEPEST_LIMIT_RE = /export const DEEPEST\s*=\s*(\d+)/;
const RECOVER_KEEP_LOG_RE =
  /recoverKeepLog|recoverSome|recoverSomeKeepLog|rollback\.checkpoint/i;
const FROZEN_PENDING_LOG_RE = /frozen\s*=\s*.*pending|copyOnSnapshotWriter/i;
const EVENT_SOURCING_CAPSULE_RE =
  /EventSourcingLogic|replayEvents|writeEvent\(|StateReader/i;
const CAPABILITY_ESCAPE_LINT_RE =
  /escaped_capability|delay_capture_escape|closure_capability_escape/i;
const ASSUME_SAFE_TCB_RE =
  /assumeSafe|assume-safe|tcbManifest|safeModeBoundary/i;
const RWSA_BUNDLE_RE =
  /ReaderWriterStateAbort|createRwsaCapabilities|StateWriter/i;
const SHARED_FIBER_MUT_CAP_RE =
  /sharedMutableCapability|crossFiberMutableState/i;
const CFSUB_CAPTURE_TYPE_RE =
  /captureSetSubtyping|CFSubInference|reachCapability/i;
const SCALA_BOUNDARY_DSL_RE = /scala\.util\.boundary|contextFunctionSyntax/i;
const TREE_BLOB_LINE_RE = /^blob\s+\d+\s+(.+)$/gm;
const CORE_SCALA_BLOB_RE = /^core\/src\/main\/scala\/purelogic\/[^/]+\.scala$/;
const TEST_SCALA_BLOB_RE = /^core\/src\/test\/scala\/.+\.scala$/;
const EXAMPLE_SCALA_BLOB_RE = /^examples\/src\/main\/scala\/.+\.scala$/;
const DOC_MD_BLOB_RE = /^docs\/[^/]+\.md$/;
const BENCH_BLOB_RE = /^benchmarks\/.+$/;
const SAFE_MODE_IMPORT_RE = /import language\.experimental\.safe/;
const ASSUME_SAFE_ANNOT_RE = /@caps\.assumeSafe/;
const BENCH_NEVER_FAILS_RE =
  /if\s*\(\s*false\s*\)\s*(?:fail|ZPure\.fail|ReaderWriterStateT\.liftF|MonadError|TL\.E\.raise|Left)/g;
const BENCH_CATS_LIST_RANGE_RE = /List\.range\(0,\s*n\)\.traverse_/g;
const LINE_SPLIT_RE = /\r?\n/;
const DORECOVER_TRY_FINALLY_RE =
  /private def doRecover[\s\S]*?try[\s\S]*?finally/;
const FROM_STATE_NOTGIVEN_RE =
  /given fromState\[S\]\(using[^\n]*NotGiven\[StateWriter/;
const ROLLBACK_NOTGIVEN_AMBIGUITY_COMMENT_RE =
  /StateWriter` search is ambiguous[\s\S]*?NotGiven` succeeds/;
const REPLAY_PER_TRANSITION_ONLY_RE =
  /def replayEvents[\s\S]*?events\.foreach\(applyTransition\(_\)\)/;

const collectFiles = (dirAbs, ext, out = []) => {
  if (!existsSync(dirAbs)) {
    return out;
  }
  for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const full = join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, ext, out);
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
};

const workspacePackages = readdirSync(join(REPO, "packages"), {
  withFileTypes: true,
})
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const evalSchemaSrc = readText("packages/core/src/schemas/evaluation.ts");
const specialFormsStart = evalSchemaSrc.indexOf(
  "export const SPECIAL_FORM_NAMES"
);
const specialFormsEnd = evalSchemaSrc.indexOf("] as const;", specialFormsStart);
const specialFormsSlice =
  specialFormsStart >= 0 && specialFormsEnd > specialFormsStart
    ? evalSchemaSrc.slice(specialFormsStart, specialFormsEnd)
    : "";
const specialFormsCount = [
  ...specialFormsSlice.matchAll(SPECIAL_FORM_LITERAL_RE),
].length;

const calmKernelSrc = readText("packages/core/src/logic/calm-kernel.ts");
const linearMatch = LINEAR_OPS_ARRAY_RE.exec(calmKernelSrc);
const markovMatch = MARKOV_OPS_ARRAY_RE.exec(calmKernelSrc);
const linearOpsCount = linearMatch
  ? [...linearMatch[1].matchAll(STRING_LITERAL_RE)].length
  : 0;
const markovOpsCount = markovMatch
  ? [...markovMatch[1].matchAll(STRING_LITERAL_RE)].length
  : 0;

const lintSrc = readText("packages/core/src/analysis/lint.ts");
const foundTypeStart = lintSrc.indexOf("const found = raw as {");
const foundTypeEnd = lintSrc.indexOf("};", foundTypeStart);
const foundTypeSlice =
  foundTypeStart >= 0 && foundTypeEnd > foundTypeStart
    ? lintSrc.slice(foundTypeStart, foundTypeEnd)
    : "";
const lintRulesCount = [...foundTypeSlice.matchAll(LINT_FOUND_KEY_RE)].length;

const compiledSrc = readText("packages/core/src/evaluation/compiled.ts");
const deepestMatch = DEEPEST_LIMIT_RE.exec(compiledSrc);
const deepestLimit = deepestMatch ? Number(deepestMatch[1]) : 0;

const funcModSrc = readText("packages/core/src/modules/func.ts");
const contSrc = readText("packages/core/src/modules/lib/continuations.ts");
const setSrc = readText("packages/core/src/evaluation/special-forms/set.ts");
const errorsSrc = readText("packages/core/src/errors/evaluation.ts");
const logicSfSrc = readText(
  "packages/core/src/evaluation/special-forms/logic.ts"
);
const sandboxSrc = readText("packages/core/src/evaluation/sandbox.ts");
const journalSrc = readText("packages/core/src/logic/journal.ts");
const checksSrc = readText("packages/core/src/analysis/checks.ts");
const govSrc = readText("packages/agent/src/governance.ts");
const permSrc = readText("packages/agent/src/harness-permissions-kernel.ts");
const benchSrc = readText("packages/metrics/src/benchmarks.ts");

const countLines = (txt) =>
  txt ? txt.trimEnd().split(LINE_SPLIT_RE).length : 0;

const specFiles = collectFiles(join(REPO, "specs"), ".lion.json");
let specsUsingSet = 0;
let specsUsingAssuming = 0;
let specsUsingDelay = 0;
let specsUsingCatch = 0;
let specsUsingRaise = 0;
let specsUsingReset = 0;
let specsUsingShift = 0;

for (const file of specFiles) {
  const txt = readFileSync(file, "utf8");
  if (txt.includes('"set!"')) {
    specsUsingSet += 1;
  }
  if (txt.includes('"assuming"')) {
    specsUsingAssuming += 1;
  }
  if (txt.includes('"delay"')) {
    specsUsingDelay += 1;
  }
  if (txt.includes('"func/catch"')) {
    specsUsingCatch += 1;
  }
  if (txt.includes('"func/raise"')) {
    specsUsingRaise += 1;
  }
  if (txt.includes('"func/reset"')) {
    specsUsingReset += 1;
  }
  if (txt.includes('"func/shift"')) {
    specsUsingShift += 1;
  }
}

// Audit saved PureLogic repository tree & core Scala files verbatim
const treeTxt = readText("research/sources/gp-repo-tree.txt");
const blobs = [...treeTxt.matchAll(TREE_BLOB_LINE_RE)].map((m) => m[1]);
const plCoreScalaCount = blobs.filter((b) => CORE_SCALA_BLOB_RE.test(b)).length;
const plTestScalaCount = blobs.filter((b) => TEST_SCALA_BLOB_RE.test(b)).length;
const plExampleScalaCount = blobs.filter((b) =>
  EXAMPLE_SCALA_BLOB_RE.test(b)
).length;
const plDocMdCount = blobs.filter((b) => DOC_MD_BLOB_RE.test(b)).length;
const plBenchFileCount = blobs.filter((b) => BENCH_BLOB_RE.test(b)).length;

const plCoreSources = [
  "gp-core-logic.txt",
  "gp-core-abort.txt",
  "gp-core-reader.txt",
  "gp-core-writer.txt",
  "gp-core-state.txt",
  "gp-core-rollback.txt",
  "gp-core-eventsourcing.txt",
  "gp-core-package.txt",
  "gp-core-syntax.txt",
];
let plSafeModeCoreFiles = 0;
let plAssumeSafeCoreFiles = 0;
let plCoreTotalLoc = 0;
let plCoreSafeModeLoc = 0;
let plCoreAssumeSafeLoc = 0;
for (const name of plCoreSources) {
  const txt = readText(`research/sources/${name}`);
  const loc = countLines(txt);
  plCoreTotalLoc += loc;
  if (SAFE_MODE_IMPORT_RE.test(txt)) {
    plSafeModeCoreFiles += 1;
    plCoreSafeModeLoc += loc;
  }
  if (ASSUME_SAFE_ANNOT_RE.test(txt)) {
    plAssumeSafeCoreFiles += 1;
    plCoreAssumeSafeLoc += loc;
  }
}
const plAssumeSafeTcbPct =
  plCoreTotalLoc > 0
    ? Math.round((plCoreAssumeSafeLoc * 100) / plCoreTotalLoc)
    : 0;

const abortSrc = readText("research/sources/gp-core-abort.txt");
const rollbackSrc = readText("research/sources/gp-core-rollback.txt");
const eventSourcingSrc = readText("research/sources/gp-core-eventsourcing.txt");
const plAbortDoRecoverHasTryFinally = DORECOVER_TRY_FINALLY_RE.test(abortSrc);
const plRollbackFromStateChecksNotGiven =
  FROM_STATE_NOTGIVEN_RE.test(rollbackSrc);
const plRollbackDocumentsNotGivenAmbiguity =
  ROLLBACK_NOTGIVEN_AMBIGUITY_COMMENT_RE.test(rollbackSrc);
const plReplayPerTransitionOnly =
  REPLAY_PER_TRANSITION_ONLY_RE.test(eventSourcingSrc);

const rwstBenchSrc = readText("research/sources/gp-bench-rwst.txt");
const benchDeadFailBranches = [...rwstBenchSrc.matchAll(BENCH_NEVER_FAILS_RE)]
  .length;
const benchCatsListRangeSites = [
  ...rwstBenchSrc.matchAll(BENCH_CATS_LIST_RANGE_RE),
].length;

const coreFuncCatchUsesIsCatchable = funcModSrc.includes("isCatchable");
const coreErrorsHasSteeringGuard =
  errorsSrc.includes("export const isCatchable") &&
  errorsSrc.includes("!STEERING.has(error)");
const coreSandboxSteersResourceLimit = sandboxSrc.includes(
  "steers(new ResourceLimitError("
);
const coreSetUsesScopeMadeGuard = setSrc.includes("(scope.made ?? 0) > since");
const coreJournalTsLoc = countLines(journalSrc);
const coreLintSpecGenerated = lintSrc.includes(
  "Generated from specs/analysis-lint.lion.json"
);
const coreFuncSpecGenerated = funcModSrc.includes(
  "Generated from specs/mod-func.lion.json"
);

const benchRaw = readText("research/sources/gp-bench-results.txt");
const benchRows = benchRaw ? JSON.parse(benchRaw) : [];
const bySize = new Map();
for (const row of benchRows) {
  const name = String(row.benchmark).split(".").pop();
  const size = String(row.params?.size ?? "");
  const thr = Number(row.primaryMetric?.score ?? 0);
  const alloc = Number(
    row.secondaryMetrics?.["gc.alloc.rate.norm"]?.score ?? 0
  );
  if (!bySize.has(size)) {
    bySize.set(size, {});
  }
  bySize.get(size)[name] = { alloc, thr };
}

const s1000 = bySize.get("1000") ?? {};
const s10000 = bySize.get("10000") ?? {};
const ratio = (a, b) => (b > 0 ? Number((a / b).toFixed(2)) : 0);
const toSiKb = (bytes) => (bytes > 0 ? Math.round(bytes / 1000) : 0);

const hasBaseline =
  logicSfSrc.includes("export const evaluateAssuming") &&
  sandboxSrc.includes("export class ExecutionMeter") &&
  funcModSrc.includes('"catch":') &&
  contSrc.includes("A continuation was resumed a second time") &&
  setSrc.includes("export const refusedSet") &&
  calmKernelSrc.includes("export const classifyEffectTier") &&
  lintRulesCount >= 12 &&
  journalSrc.includes("export interface JournalCheckpoint");

const combinedCoreSurface = `${funcModSrc}\n${contSrc}\n${setSrc}\n${logicSfSrc}\n${sandboxSrc}\n${journalSrc}\n${lintSrc}\n${checksSrc}`;
const combinedAllSurface = `${combinedCoreSurface}\n${govSrc}\n${permSrc}\n${benchSrc}`;

const hasTransactionalRecover =
  RECOVER_KEEP_LOG_RE.test(combinedAllSurface) ||
  FROZEN_PENDING_LOG_RE.test(combinedAllSurface);
const hasEventSourcingCapsule =
  EVENT_SOURCING_CAPSULE_RE.test(combinedAllSurface);
const hasCapabilityEscapeLint =
  CAPABILITY_ESCAPE_LINT_RE.test(combinedCoreSurface) &&
  ASSUME_SAFE_TCB_RE.test(combinedAllSurface);
const hasRwsaBundles = RWSA_BUNDLE_RE.test(combinedAllSurface);
const hasSharedFiberMutCaps = SHARED_FIBER_MUT_CAP_RE.test(combinedAllSurface);
const hasCfSubInCore = CFSUB_CAPTURE_TYPE_RE.test(combinedCoreSurface);
const hasUnscopedMutInRules = !setSrc.includes("refusedSet");
const hasNonJsonScalaDsl = SCALA_BOUNDARY_DSL_RE.test(combinedCoreSurface);

const lines = [
  `Lion ghostdogpr/purelogic live host audit — HEAD ${head} (@lionlang/core@${coreVersion}), 2026-12-08`,
  "",
  "== Section 1: PureLogic Repository Completeness & JMH Raw Audit ==",
  `purelogic_repo_total_blobs=${blobs.length}`,
  `purelogic_core_scala_files=${plCoreScalaCount}`,
  `purelogic_core_safe_mode_files=${plSafeModeCoreFiles}`,
  `purelogic_core_assume_safe_tcb_files=${plAssumeSafeCoreFiles}`,
  `purelogic_core_total_loc=${plCoreTotalLoc}`,
  `purelogic_core_safe_mode_loc=${plCoreSafeModeLoc}`,
  `purelogic_core_assume_safe_tcb_loc=${plCoreAssumeSafeLoc}`,
  `purelogic_core_assume_safe_tcb_loc_pct=${plAssumeSafeTcbPct}`,
  `purelogic_abort_dorecover_has_try_finally=${plAbortDoRecoverHasTryFinally}`,
  `purelogic_rollback_from_state_checks_notgiven=${plRollbackFromStateChecksNotGiven}`,
  `purelogic_rollback_documents_notgiven_ambiguity=${plRollbackDocumentsNotGivenAmbiguity}`,
  `purelogic_eventsourcing_replay_per_transition_only=${plReplayPerTransitionOnly}`,
  `purelogic_test_scala_files=${plTestScalaCount}`,
  `purelogic_example_scala_files=${plExampleScalaCount}`,
  `purelogic_doc_md_files=${plDocMdCount}`,
  `purelogic_bench_files=${plBenchFileCount}`,
  `purelogic_bench_dead_fail_branches=${benchDeadFailBranches}`,
  `purelogic_bench_cats_list_range_alloc_sites=${benchCatsListRangeSites}`,
  "purelogic_bench_abort_path_benchmarks=0",
  `purelogic_jmh_size1000_vs_zpure_speedup_x=${ratio(s1000.purelogic?.thr, s1000.zpure?.thr)}`,
  `purelogic_jmh_size1000_vs_catsmtl_speedup_x=${ratio(s1000.purelogic?.thr, s1000.catsMtl?.thr)}`,
  `purelogic_jmh_size1000_vs_catsmtl_alloc_ratio_x=${ratio(s1000.catsMtl?.alloc, s1000.purelogic?.alloc)}`,
  `purelogic_jmh_size10000_purelogic_alloc_kb=${toSiKb(s10000.purelogic?.alloc)}`,
  `purelogic_jmh_size10000_zpure_alloc_kb=${toSiKb(s10000.zpure?.alloc)}`,
  `purelogic_jmh_size10000_turbolift_alloc_kb=${toSiKb(s10000.turbolift?.alloc)}`,
  `purelogic_jmh_size10000_kyo_alloc_kb=${toSiKb(s10000.kyo?.alloc)}`,
  `purelogic_jmh_size10000_catsrwst_alloc_kb=${toSiKb(s10000.catsRwst?.alloc)}`,
  `purelogic_jmh_size10000_catsmtl_alloc_kb=${toSiKb(s10000.catsMtl?.alloc)}`,
  `purelogic_jmh_size10000_vs_zpure_speedup_x=${ratio(s10000.purelogic?.thr, s10000.zpure?.thr)}`,
  `purelogic_jmh_size10000_vs_zpure_alloc_ratio_x=${ratio(s10000.zpure?.alloc, s10000.purelogic?.alloc)}`,
  `purelogic_jmh_size10000_vs_turbolift_speedup_x=${ratio(s10000.purelogic?.thr, s10000.turbolift?.thr)}`,
  `purelogic_jmh_size10000_vs_turbolift_alloc_ratio_x=${ratio(s10000.turbolift?.alloc, s10000.purelogic?.alloc)}`,
  `purelogic_jmh_size10000_vs_kyo_speedup_x=${ratio(s10000.purelogic?.thr, s10000.kyo?.thr)}`,
  `purelogic_jmh_size10000_vs_kyo_alloc_ratio_x=${ratio(s10000.kyo?.alloc, s10000.purelogic?.alloc)}`,
  `purelogic_jmh_size10000_vs_catsrwst_speedup_x=${ratio(s10000.purelogic?.thr, s10000.catsRwst?.thr)}`,
  `purelogic_jmh_size10000_vs_catsrwst_alloc_ratio_x=${ratio(s10000.catsRwst?.alloc, s10000.purelogic?.alloc)}`,
  `purelogic_jmh_size10000_vs_catsmtl_speedup_x=${ratio(s10000.purelogic?.thr, s10000.catsMtl?.thr)}`,
  `purelogic_jmh_size10000_vs_catsmtl_alloc_ratio_x=${ratio(s10000.catsMtl?.alloc, s10000.purelogic?.alloc)}`,
  "",
  "== Section 2: Live Lion Codebase Surface Audit ==",
  `workspace_packages_count=${workspacePackages.length}`,
  `core_special_forms_count=${specialFormsCount}`,
  `core_calm_linear_effect_ops_count=${linearOpsCount}`,
  `core_calm_markov_effect_ops_count=${markovOpsCount}`,
  `core_analysis_lint_rules_count=${lintRulesCount}`,
  `core_compiled_deepest_stack_limit=${deepestLimit}`,
  `core_journal_ts_loc=${coreJournalTsLoc}`,
  `core_func_catch_uses_is_catchable=${coreFuncCatchUsesIsCatchable}`,
  `core_errors_has_steering_guard=${coreErrorsHasSteeringGuard}`,
  `core_sandbox_steers_resource_limit_error=${coreSandboxSteersResourceLimit}`,
  `core_set_uses_scope_made_timestamp_guard=${coreSetUsesScopeMadeGuard}`,
  `core_lint_ts_spec_generated=${coreLintSpecGenerated}`,
  `core_func_ts_spec_generated=${coreFuncSpecGenerated}`,
  `specs_total_count=${specFiles.length}`,
  `specs_using_set_count=${specsUsingSet}`,
  `specs_using_assuming_count=${specsUsingAssuming}`,
  `specs_using_delay_count=${specsUsingDelay}`,
  `specs_using_func_catch_count=${specsUsingCatch}`,
  `specs_using_func_raise_count=${specsUsingRaise}`,
  `specs_using_func_reset_count=${specsUsingReset}`,
  `specs_using_func_shift_count=${specsUsingShift}`,
  "",
  "== Section 3: Live Capability Verdicts ==",
  `has_scoped_counterfactual_sandbox_and_effect_lint_baseline=${hasBaseline}`,
  `has_transactional_recover_and_copy_on_snapshot_writer=${hasTransactionalRecover}`,
  `has_capability_mediated_event_sourcing_capsule=${hasEventSourcingCapsule}`,
  `has_static_capability_escape_and_tcb_safe_lint=${hasCapabilityEscapeLint}`,
  `has_rwsa_direct_style_capability_bundles=${hasRwsaBundles}`,
  `has_shared_mutable_capabilities_across_concurrent_fibers=${hasSharedFiberMutCaps}`,
  `has_full_cfsub_capture_type_inference_in_core=${hasCfSubInCore}`,
  `has_unscoped_direct_mutation_in_datalog_rules=${hasUnscopedMutInRules}`,
  `has_non_json_scala_context_function_dsl_in_core=${hasNonJsonScalaDsl}`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-gp-20261208.txt",
  `${lines.join("\n")}\n`
);
