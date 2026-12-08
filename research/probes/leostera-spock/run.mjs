// Live host audit of Lion's verification, temporal logic, trace conformance,
// SMT/PDR proving, CLI verify/suite, and Datalog policy surfaces against leostera/spock.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const LTL_CTL_RE =
  /\b(?:possibly|inevitably|always_branch|potentially_always|possibly_next|AG|AF|EF|EG)\b/;
const LTL_BOUNDED_RE = /\b(?:boundedWithin|within_steps|withinK)\b|"within"/;
const LTL_PAST_RE = /\b(?:once|historically|since|previously|pastMonitor)\b/;
const LTL_PROB_RE = /\b(?:almost_surely|almostSurely|positivelyExists|mdp)\b/i;
const TRACE_FRONTIER_RE = /\b(?:frontier|hiddenSteps|hidden_steps)\b/;
const TRACE_COVERAGE_RE =
  /\b(?:requireAllActions|requireAllFields|maxStutters|coverageGate)\b/;
const TRACE_FAILFAST_RE =
  /\b(?:Number\.isFinite|rejectNonFinite|rejectNull|emptyStruct)\b/;
const BMC_TRIAGE_RE =
  /\b(?:triageDepth|triageCti|ctiTriage|reachabilityTriage)\b/;
const BMC_WD_INV_RE = /\b(?:wellDefined|wdInv|wd_inv|checkWellDefined)\b/;
const CLI_EXPECT_RE = /\b(?:ignore-expect|ignoreExpect|expectation_matched)\b/;
const CLI_GENERATE_RE =
  /\b(?:cover_actions|test-generation|generateOpportunities)\b/;
const BUG_MODEL_POLICY_RE = /bug-model|expect-violation/i;
const TRACE_HINT_REORDER_RE =
  /const\s+ordered\s*=\s*\(hintAction\s*!==\s*undefined\)/;
const TRACE_STRICT_HINT_RE = /\b(?:strictActionHint|strictHint)\b/;
const TRACE_KERNEL_GATE_RE = /\b(?:malformed|requireAllActions|maxStutters)\b/;
const TEMPORAL_STALE_CTL_DOC_RE = /\bCTL\/LTL\b/;
const INGEST_NULL_COERCE_RE =
  /\(\(v\)\s*===\s*null\)\s*\|\|\s*\(\(v\)\s*===\s*undefined\)/;
const OUTER_BOUNDARY_PURE_CEILING_RE =
  /\["package_pure_ceiling",\s*"(core|cli)",\s*(\d+)\]/g;
const LINE_SPLIT_RE = /\r?\n/;
const GPU_BACKEND_RE = /metal|cuda|wgsl|spock_gpu/i;
const SPOCK_CRATE_TREE_RE = /^blob (\d+) crates\/([a-z0-9_]+)\//;

const countLines = (text) =>
  text.length === 0 ? 0 : text.trimEnd().split(LINE_SPLIT_RE).length;

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const listFiles = (relDir, suffix) => {
  const full = join(REPO, relDir);
  if (!existsSync(full)) {
    return [];
  }
  return readdirSync(full)
    .filter((f) => f.endsWith(suffix))
    .sort();
};

const { commit: head, coreVersion, cliVersion } = probeHeader(REPO);

const logicFiles = listFiles("packages/core/src/logic", ".ts");
const policyFiles = listFiles("policy/invariants", ".json");
const skillDirs = existsSync(join(REPO, "skills"))
  ? readdirSync(join(REPO, "skills"), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
  : [];

const ltlSrc = readText("packages/core/src/logic/ltl.ts");
const temporalSrc = readText("packages/core/src/logic/temporal.ts");
const symbolicTemporalSrc = readText(
  "packages/core/src/logic/symbolic-temporal.ts"
);
const traceSrc = readText("packages/core/src/logic/trace.ts");
const traceKernelSrc = readText("packages/core/src/logic/trace-kernel.ts");
const temporalKernelSrc = readText(
  "packages/core/src/logic/temporal-kernel.ts"
);
const bmcSrc = readText("packages/core/src/logic/bmc.ts");
const smtSrc = readText("packages/core/src/logic/smt.ts");
const pdrSrc = readText("packages/core/src/logic/pdr.ts");
const certSrc = readText("packages/core/src/logic/certificate.ts");
const verifySrc = readText("packages/core/src/logic/verify.ts");
const astCommandsSrc = readText("packages/cli/src/ast-commands.ts");
const astToolsSrc = readText("packages/cli/src/ast-tools.ts");
const traceIngestSrc = readText("packages/cli/src/trace-ingest.ts");
const outerBoundaryPolicySrc = readText(
  "policy/invariants/outer-host-boundary.json"
);
const hasCommandParsimonyPolicy = policyFiles.includes(
  "command-surface-parsimony.json"
);

const temporalCombined = `${ltlSrc}\n${temporalSrc}`;
const hasCtlBranching = LTL_CTL_RE.test(temporalCombined);
const hasBoundedWithin = LTL_BOUNDED_RE.test(temporalCombined);
const hasPastLtl = LTL_PAST_RE.test(temporalCombined);
const hasProbMdp = LTL_PROB_RE.test(temporalCombined);

const traceReordersHintWithoutStrictReject =
  TRACE_HINT_REORDER_RE.test(traceSrc) && !TRACE_STRICT_HINT_RE.test(traceSrc);
const hasTraceFrontier = TRACE_FRONTIER_RE.test(traceSrc);
const hasTraceCoverageGates = TRACE_COVERAGE_RE.test(traceSrc);
const hasTraceFailFastSanitization = TRACE_FAILFAST_RE.test(traceSrc);
const traceKernelChecksCoverageOrMalformed =
  TRACE_KERNEL_GATE_RE.test(traceKernelSrc);
const temporalDocClaimsCtlWithoutImpl =
  TEMPORAL_STALE_CTL_DOC_RE.test(temporalSrc) && !hasCtlBranching;
const traceIngestCoercesNullToEmpty =
  INGEST_NULL_COERCE_RE.test(traceIngestSrc);

const pureCeilings = { cli: -1, core: -1 };
for (const match of outerBoundaryPolicySrc.matchAll(
  OUTER_BOUNDARY_PURE_CEILING_RE
)) {
  const pkg = match[1];
  const cap = Number(match[2]);
  if (pkg === "core" || pkg === "cli") {
    pureCeilings[pkg] = cap;
  }
}

const targetLoc = {
  bmc: countLines(bmcSrc),
  ltl: countLines(ltlSrc),
  temporal: countLines(temporalSrc),
  temporalKernel: countLines(temporalKernelSrc),
  trace: countLines(traceSrc),
  traceKernel: countLines(traceKernelSrc),
};

const hasBmcCtiTriage = BMC_TRIAGE_RE.test(bmcSrc);
const hasWdInvObligations = BMC_WD_INV_RE.test(bmcSrc);
const hasPdrStrengthening =
  pdrSrc.includes("export const runPdrStrengthening") ||
  bmcSrc.includes("runPdrStrengthening");
const hasSymbolicLiveness = symbolicTemporalSrc.includes(
  "export const proveSymbolicLiveness"
);
const hasSymbolicRefinement = symbolicTemporalSrc.includes(
  "export const proveSymbolicRefinement"
);
const hasInMemoryDpllT =
  smtSrc.includes("DpllTCertificate") &&
  certSrc.includes("export const refute") &&
  verifySrc.includes("verifyProof");
const hasInterfaceSplitVerifyCache =
  astToolsSrc.includes("verdicts.json") &&
  astCommandsSrc.includes("interface-split");
const hasExpectSuiteGrading = CLI_EXPECT_RE.test(
  `${astCommandsSrc}\n${astToolsSrc}`
);
const hasModelTestGenerate = CLI_GENERATE_RE.test(
  `${astCommandsSrc}\n${astToolsSrc}\n${temporalSrc}`
);
const hasBugModelPolicy = policyFiles.some((f) => BUG_MODEL_POLICY_RE.test(f));
const hasGpuBackend = logicFiles.some((f) => GPU_BACKEND_RE.test(f));
const hasTraceIngestRedaction = traceIngestSrc.includes(
  "export const redactTraceText"
);

// Measure spock_gpu size from saved repo tree for complexity grounding
const spockTree = readText("research/sources/ls-repo-tree.txt");
let spockGpuBytes = 0;
let spockGpuFiles = 0;
let spockCrateCount = 0;
const spockCrates = new Set();
for (const line of spockTree.split("\n")) {
  const m = SPOCK_CRATE_TREE_RE.exec(line.trim());
  if (m) {
    const bytes = Number(m[1]);
    const crate = m[2];
    spockCrates.add(crate);
    if (crate === "spock_gpu") {
      spockGpuBytes += bytes;
      spockGpuFiles += 1;
    }
  }
}
spockCrateCount = spockCrates.size;

const lines = [
  `Lion host audit for leostera-spock at commit ${head} (@lionlang/core ${coreVersion}, @lionlang/cli ${cliVersion}).`,
  "",
  "== repo_inventory",
  `lion_logic_ts_files=${logicFiles.length}`,
  `lion_policy_invariants=${policyFiles.length}`,
  `lion_skills=${skillDirs.length} (${skillDirs.join(", ")})`,
  `spock_workspace_crates_in_tree=${spockCrateCount}`,
  `spock_gpu_crate_files=${spockGpuFiles}`,
  `spock_gpu_crate_bytes=${spockGpuBytes}`,
  "",
  "== baseline_strengths",
  `lion_in_memory_dpll_t_and_proof_valid=${hasInMemoryDpllT}`,
  `lion_ic3_pdr_strengthening=${hasPdrStrengthening}`,
  `lion_symbolic_ranking_liveness=${hasSymbolicLiveness}`,
  `lion_symbolic_stuttering_refinement=${hasSymbolicRefinement}`,
  `lion_interface_split_verdict_cache=${hasInterfaceSplitVerifyCache}`,
  `lion_trace_ingest_secret_redaction=${hasTraceIngestRedaction}`,
  "",
  "== temporal_and_probabilistic_gaps",
  `lion_ctl_branching=${hasCtlBranching}`,
  `lion_bounded_within=${hasBoundedWithin}`,
  `lion_past_time_ltl=${hasPastLtl}`,
  `lion_qualitative_mdp_probability=${hasProbMdp}`,
  "",
  "== smt_triage_and_wd_gaps",
  `lion_automatic_cti_reachability_triage=${hasBmcCtiTriage}`,
  `lion_wd_inv_partial_op_obligations=${hasWdInvObligations}`,
  "",
  "== trace_conformance_gaps",
  `lion_trace_reorders_hint_without_strict_reject=${traceReordersHintWithoutStrictReject}`,
  `lion_trace_partial_frontier=${hasTraceFrontier}`,
  `lion_trace_coverage_gates=${hasTraceCoverageGates}`,
  `lion_trace_fail_fast_sanitization=${hasTraceFailFastSanitization}`,
  `lion_trace_kernel_checks_coverage_or_malformed=${traceKernelChecksCoverageOrMalformed}`,
  `lion_trace_ingest_coerces_null_to_empty=${traceIngestCoercesNullToEmpty}`,
  "",
  "== policy_and_bloat_boundaries",
  `lion_temporal_doc_claims_ctl_without_impl=${temporalDocClaimsCtlWithoutImpl}`,
  `lion_policy_core_pure_file_ceiling=${pureCeilings.core}`,
  `lion_policy_cli_pure_file_ceiling=${pureCeilings.cli}`,
  `lion_policy_command_surface_parsimony=${hasCommandParsimonyPolicy}`,
  `lion_target_loc_temporal=${targetLoc.temporal}`,
  `lion_target_loc_ltl=${targetLoc.ltl}`,
  `lion_target_loc_bmc=${targetLoc.bmc}`,
  `lion_target_loc_trace=${targetLoc.trace}`,
  `lion_target_loc_temporal_kernel=${targetLoc.temporalKernel}`,
  `lion_target_loc_trace_kernel=${targetLoc.traceKernel}`,
  "",
  "== suite_generation_and_gpu_boundaries",
  `lion_expect_graded_verification_suites=${hasExpectSuiteGrading}`,
  `lion_bug_model_policy_invariant=${hasBugModelPolicy}`,
  `lion_model_derived_test_generation=${hasModelTestGenerate}`,
  `lion_gpu_model_checker_backend=${hasGpuBackend}`,
  "",
  "== summary",
  `Lion already ships ${logicFiles.length} core logic modules (in-memory DPLL(T), IC3/PDR, symbolic ranking liveness, symbolic refinement, kernel proof/valid?) and ${policyFiles.length} modular Datalog policy invariants plus interface-split verdict caching, while lacking CTL/bounded/past/MDP temporal operators, automatic CTI reachability triage + wd-INV partial-op obligations, trace coverage + fail-fast sanitization gates, expectation-graded suites + bug-model policy, and discovery-first model-derived test generation; deferring spock_gpu avoids ${spockGpuBytes} bytes across ${spockGpuFiles} GPU backend files.`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-ls-20261208.txt",
  `${lines.join("\n")}\n`
);
