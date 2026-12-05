// Deterministic host codebase audit for `laws-of-physics-and-kolmogorov-complexity` (lpkc).
// Routes all writes to `research/sources/` through `emitOrSnapshot` (safe-runner.mjs).
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitOrSnapshot } from "../safe-runner.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");

const gitHead = execSync("git rev-parse --short HEAD", {
  cwd: repoRoot,
  encoding: "utf8",
}).trim();

const walkFiles = (dir, pred) => {
  const out = [];
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === ".cache"
      ) {
        continue;
      }
      out.push(...walkFiles(full, pred));
    } else if (pred(full)) {
      out.push(full);
    }
  }
  return out.sort();
};

// 1. Core host boundary vs self-hosted specs audit (Elmoznino machine-vs-program separation)
const coreSrcDir = join(repoRoot, "packages/core/src");
const coreNonTestTs = walkFiles(
  coreSrcDir,
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.includes("/tests/")
);
let coreGeneratedCount = 0;
let coreHandwrittenHostCount = 0;
let coreGeneratedBytes = 0;
let coreHostBytes = 0;
const hostBoundaryFiles = [];
for (const f of coreNonTestTs) {
  const txt = readFileSync(f, "utf8");
  const bytes = statSync(f).size;
  if (txt.startsWith("// Generated from specs/")) {
    coreGeneratedCount += 1;
    coreGeneratedBytes += bytes;
  } else {
    coreHandwrittenHostCount += 1;
    coreHostBytes += bytes;
    hostBoundaryFiles.push(relative(repoRoot, f));
  }
}

const specsAll = walkFiles(join(repoRoot, "specs"), (f) =>
  f.endsWith(".lion.json")
);
const coreSpecs = specsAll.filter(
  (f) => dirname(f) === join(repoRoot, "specs")
);

// 2. Metrics complexity & induction modules audit
const metricsSrcDir = join(repoRoot, "packages/metrics/src");
const codeMetricsText = readFileSync(join(metricsSrcDir, "code.ts"), "utf8");
const bongardText = readFileSync(
  join(metricsSrcDir, "bongard-induce.ts"),
  "utf8"
);
const astCondenseText = readFileSync(
  join(metricsSrcDir, "ast-condense.ts"),
  "utf8"
);
const specProofTrustText = readFileSync(
  join(metricsSrcDir, "policy/spec-proof-trust.ts"),
  "utf8"
);

const codeMetricMeasuresMatch = codeMetricsText.match(
  /export const MEASURES = \[([\s\S]*?)\] as const;/
);
const codeMetricMeasures = codeMetricMeasuresMatch
  ? [...codeMetricMeasuresMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
  : [];

const hasHostBoundaryMdlAccounting =
  existsSync(join(metricsSrcDir, "mdl-accounting.ts")) ||
  codeMetricsText.includes("hostBoundaryBits") ||
  codeMetricsText.includes("twoPartMdl");

const bongardHasEmergenceCert =
  bongardText.includes("emergenceCertificate") ||
  bongardText.includes("heldOutBits") ||
  bongardText.includes("levinCost");

const astCondenseHasReuseCert =
  astCondenseText.includes("heldOutSavings") ||
  astCondenseText.includes("emergenceCertificate");

const specProofTrustHasSatWitness =
  specProofTrustText.includes("axiomLayerManifest") &&
  specProofTrustText.includes("jointSatisfiabilityWitness");

// 3. Core wire DAG, sandbox, scalarset, Datalog, and proof/simp audit
const wireKernelText = readFileSync(
  join(repoRoot, "packages/core/src/evaluation/wire-kernel.ts"),
  "utf8"
);
const wireText = readFileSync(
  join(repoRoot, "packages/core/src/evaluation/wire.ts"),
  "utf8"
);
const sandboxText = readFileSync(
  join(repoRoot, "packages/core/src/evaluation/sandbox.ts"),
  "utf8"
);
const weightsText = readFileSync(
  join(repoRoot, "packages/core/src/logic/weights.ts"),
  "utf8"
);
const simpText = readFileSync(
  join(repoRoot, "packages/core/src/logic/simp.ts"),
  "utf8"
);
const temporalText = readFileSync(
  join(repoRoot, "packages/core/src/logic/temporal.ts"),
  "utf8"
);

const wireHasDagCodec =
  wireKernelText.includes("DAG_TAG") &&
  wireKernelText.includes("validateDagBudget") &&
  wireText.includes("WireDagDocument");

const sandboxHasStepAndTimeLimits =
  sandboxText.includes("maxSteps") &&
  sandboxText.includes("maxDurationMs") &&
  sandboxText.includes("ResourceLimitError");

const temporalHasScalarsetSymmetry =
  temporalText.includes("scalarset") && temporalText.includes("symmetry");

const datalogHasOrbitQuotient =
  weightsText.includes("symmetryOrbit") ||
  weightsText.includes("quotientCanonicalize") ||
  weightsText.includes("liePseudogroup");

const simpHasCriticalPairOrEquivariance =
  simpText.includes("criticalPair") ||
  simpText.includes("spencerCompatibility") ||
  simpText.includes("orbitCanonicalize");

// 4. Agent & TypeSafe AI audit (GART counterfactual residual & Comparator precision weighting)
const shadowProxyText = readFileSync(
  join(repoRoot, "packages/typesafe-ai/src/shadow-proxy.ts"),
  "utf8"
);
const metaOptText = readFileSync(
  join(repoRoot, "packages/agent/src/meta-optimize.ts"),
  "utf8"
);
const governanceText = readFileSync(
  join(repoRoot, "packages/agent/src/governance.ts"),
  "utf8"
);

const shadowHasPrecisionWeighting =
  shadowProxyText.includes("inverseVariancePrecision") ||
  shadowProxyText.includes("comparatorGain");

const agentHasGartAudit =
  metaOptText.includes("counterfactualResidual") ||
  metaOptText.includes("matchedNullGap") ||
  governanceText.includes("fourLedgerBalance");

// 5. Core purity check (no continuous Lie ODE / no unbounded halting oracle in core)
const coreHasContinuousLieOde =
  existsSync(join(repoRoot, "packages/core/src/logic/lie-pseudogroup.ts")) ||
  existsSync(join(repoRoot, "packages/core/src/logic/spencer-complex.ts"));

const coreHasUnboundedOracle =
  sandboxText.includes("haltingOracle") ||
  weightsText.includes("solomonoffSearch");

const lines = [
  "# Lion Host Codebase Audit — laws-of-physics-and-kolmogorov-complexity (lpkc)",
  `commit: ${gitHead}`,
  `repo_specs_total: ${specsAll.length}`,
  `core_specs_top_level: ${coreSpecs.length}`,
  `core_non_test_ts_files: ${coreNonTestTs.length}`,
  `core_generated_ts_files: ${coreGeneratedCount}`,
  `core_handwritten_host_boundary_files: ${coreHandwrittenHostCount}`,
  `core_generated_bytes: ${coreGeneratedBytes}`,
  `core_host_boundary_bytes: ${coreHostBytes}`,
  `core_host_boundary_list: ${hostBoundaryFiles.join(", ")}`,
  `metrics_code_measures_count: ${codeMetricMeasures.length}`,
  `metrics_code_measures: ${codeMetricMeasures.join(", ")}`,
  `lion_has_two_part_machine_program_mdl_accounting: ${hasHostBoundaryMdlAccounting}`,
  `lion_has_emergence_reuse_cert_in_bongard_induce: ${bongardHasEmergenceCert}`,
  `lion_has_emergence_reuse_cert_in_ast_condense: ${astCondenseHasReuseCert}`,
  `lion_has_kt_lean_axiom_manifest_and_sat_witness: ${specProofTrustHasSatWitness}`,
  `lion_has_opt_in_wire_dag_compression_with_decode_budget: ${wireHasDagCodec}`,
  `lion_has_deterministic_sandbox_step_and_time_budget: ${sandboxHasStepAndTimeLimits}`,
  `lion_has_scalarset_symmetry_in_temporal_checker: ${temporalHasScalarsetSymmetry}`,
  `lion_has_symmetry_orbit_quotient_in_datalog_engine: ${datalogHasOrbitQuotient}`,
  `lion_has_critical_pair_or_equivariant_simp_rewriting: ${simpHasCriticalPairOrEquivariance}`,
  `lion_has_comparator_inverse_variance_precision_updater: ${shadowHasPrecisionWeighting}`,
  `lion_has_gart_matched_null_counterfactual_residual_audit: ${agentHasGartAudit}`,
  `lion_has_continuous_lie_pseudogroup_ode_in_core: ${coreHasContinuousLieOde}`,
  `lion_has_unbounded_halting_oracle_or_solomonoff_in_core: ${coreHasUnboundedOracle}`,
  `summary: Lion at ${gitHead} separates ${coreGeneratedCount} spec-generated @lionlang/core TS files (${coreGeneratedBytes} bytes) from ${coreHandwrittenHostCount} handwritten host-boundary files (${coreHostBytes} bytes) across ${specsAll.length} total repo specs, already ships opt-in wire DAG compression (${wireHasDagCodec}), deterministic sandbox budgets (${sandboxHasStepAndTimeLimits}), and temporal scalarset symmetry (${temporalHasScalarsetSymmetry}), while lacking two-part host+program MDL accounting (${hasHostBoundaryMdlAccounting}), algorithmic-emergence reuse certification in rule induction (${bongardHasEmergenceCert}), Comparator inverse-variance precision updating (${shadowHasPrecisionWeighting}), GART matched-null counterfactual-residual accounting (${agentHasGartAudit}), Datalog orbit quotienting (${datalogHasOrbitQuotient}), and explicit axiom-layer joint-satisfiability witness auditing (${specProofTrustHasSatWitness}).`,
  "",
].join("\n");

emitOrSnapshot(repoRoot, "research/sources/lion-host-lpkc.txt", lines);
