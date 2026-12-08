// Live host audit of Lion's solver, proof kernel, Datalog engine, binary codec,
// and benchmark infrastructure against Ergodis's architecture and mechanisms.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const { commit: head, coreVersion } = probeHeader(REPO);

const PROOF_MODULE_EXPORT_RE =
  /"([a-z?-]+)":\s*(?:takes|goalProofForm|withDb|over)\(/g;
const KINDED_KEY_RE = /"([a-z-]+)":\s*(?:\(proof\)|verify|check)/g;
const THEORY_CERT_KEY_RE = /"([a-z-]+)":\s*check/g;
const PROOF_SOLVER_IMPORT_RE =
  /from\s+"@\/logic\/(?:solver|smt|model|compile|symbolic|explain)"/g;
const VERIFIER_SOLVER_IMPORT_RE =
  /from\s+"@\/logic\/(?:proof|solver|smt|model|compile|symbolic|bmc|pdr|symbolic-temporal)"/g;
const CORE_HOST_LOC_CEILING_RE =
  /\["package_host_loc_ceiling",\s*"core",\s*(\d+)\]/;
const WHOLE_MODEL_CLOSURE_RE =
  /closed_world|ranked_completeness|wholeModelClosure|verifyDatalogClosure/i;
const IMPL_IDENTITY_RE =
  /implementation_identity|checkerIdentity|contractIdentity/i;
const OPAQUE_ADMISSION_RE =
  /ProofGenerating|RestrictedOnly|VerifiedRestriction|AdmissionReceipt/i;
const PRESENT_HEAD_PRUNING_RE =
  /pruneLevel|presentHeadPrune|firstWitness|stopOnFirstWitness/i;
const BUDGET_SURFACE_RE = /PrecedenceSurface|budgetSurface|prepareMultiBudget/i;
const DENSE_CERT_CODEC_RE =
  /denseCertificate|roundBlocks|preparedEncoding|encodePrepared/i;
const HARDWARE_COUNTER_RE =
  /perf_event|retiredInstructions|hardwareCounter|instructionCount/i;
const SELF_NOISE_AA_RE = /selfNoise|baselineVsBaseline|aaNoiseCalibration/i;
const NEGATIVE_CONTROL_RE = /negativeControl|predictedLoss|negative_control/i;
const ZERO_ALLOC_TEST_RE =
  /zeroAlloc|contextual_allocations|assertZeroAllocations/i;
const CORE_NATIVE_DAEMON_RE =
  /ergodis|agpl|node:child_process|node:net|net\.createServer|Bun\.spawn|bun:ffi|process\.dlopen|\bffi\b|wasm-bindgen/i;
const EXACT_BIGINT_RE = /BigInt|0n|1n|bigint/;
const CORE_PKG_LICENSE_RE = /"license":\s*"([^"]+)"/;

const coreSrcFiles = readdirSync(join(REPO, "packages/core/src"), {
  recursive: true,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

const coreLogicFiles = readdirSync(join(REPO, "packages/core/src/logic"), {
  recursive: false,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".ts"));

const coreLogicKernelFiles = coreLogicFiles.filter((f) =>
  f.endsWith("-kernel.ts")
);

const workspacePackages = readdirSync(join(REPO, "packages"), {
  withFileTypes: true,
})
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const proofModSrc = readText("packages/core/src/modules/proof.ts");
const proofLogicSrc = readText("packages/core/src/logic/proof.ts");
const solverSrc = readText("packages/core/src/logic/solver.ts");
const smtSrc = readText("packages/core/src/logic/smt.ts");
const satSrc = readText("packages/core/src/logic/sat.ts");
const explainSrc = readText("packages/core/src/logic/explain.ts");
const envelopeSrc = readText("packages/core/src/logic/envelope.ts");
const verifySrc = readText("packages/core/src/logic/verify.ts");
const compileSrc = readText("packages/core/src/logic/compile.ts");
const modelSrc = readText("packages/core/src/logic/model.ts");
const weightsSrc = readText("packages/core/src/logic/weights.ts");
const certificateSrc = readText("packages/core/src/logic/certificate.ts");
const ltlSrc = readText("packages/core/src/logic/ltl.ts");
const temporalSrc = readText("packages/core/src/logic/temporal.ts");
const symbolicTemporalSrc = readText(
  "packages/core/src/logic/symbolic-temporal.ts"
);
const simpSrc = readText("packages/core/src/logic/simp.ts");
const traceSrc = readText("packages/core/src/logic/trace.ts");
const sandboxSrc = readText("packages/core/src/evaluation/sandbox.ts");
const columnarSrc = readText("packages/core/src/logic/columnar-block-codec.ts");
const exactSrc = readText("packages/core/src/numbers/exact.ts");
const corePkgJson = readText("packages/core/package.json");
const outerHostPolicySrc = readText(
  "policy/invariants/outer-host-boundary.json"
);
const cliAstCmdsSrc = readText("packages/cli/src/ast-commands.ts");
const benchSrc = readText("packages/metrics/src/benchmarks.ts");
const pairedKernelSrc = readText("packages/metrics/src/paired-bench-kernel.ts");
const evolutionSrc = readText("packages/metrics/src/evolution-search.ts");
const metaOptSrc = readText("packages/agent/src/meta-optimize.ts");

const proofPrimitivesCount = [...proofModSrc.matchAll(PROOF_MODULE_EXPORT_RE)]
  .length;
const kindedStart = proofLogicSrc.indexOf("const KINDED_PROOF_VERIFIERS");
const kindedSlice =
  kindedStart >= 0 ? proofLogicSrc.slice(kindedStart, kindedStart + 1600) : "";
const kindedVerifiersLiteralCount = [...kindedSlice.matchAll(KINDED_KEY_RE)]
  .length;
const theoryCertStart = smtSrc.indexOf("export const THEORY_CERT_VERIFIERS");
const theoryCertSlice =
  theoryCertStart >= 0
    ? smtSrc.slice(theoryCertStart, theoryCertStart + 600)
    : "";
const theoryCertVerifiersCount = [
  ...theoryCertSlice.matchAll(THEORY_CERT_KEY_RE),
].length;
const kindedVerifiersTotalCount =
  kindedVerifiersLiteralCount + theoryCertVerifiersCount;
const proofSolverImportsCount = [
  ...proofLogicSrc.matchAll(PROOF_SOLVER_IMPORT_RE),
].length;
const verifySolverImportsCount = [
  ...verifySrc.matchAll(VERIFIER_SOLVER_IMPORT_RE),
].length;
const envelopeSolverImportsCount = [
  ...envelopeSrc.matchAll(VERIFIER_SOLVER_IMPORT_RE),
].length;
const proofHasModuleLoadProverRegistration = proofLogicSrc.includes(
  "registerModelProvers("
);
const subverifierSources = [
  { name: "certificate.ts", src: certificateSrc },
  { name: "smt.ts", src: smtSrc },
  { name: "ltl.ts", src: ltlSrc },
  { name: "temporal.ts", src: temporalSrc },
  { name: "symbolic-temporal.ts", src: symbolicTemporalSrc },
  { name: "simp.ts", src: simpSrc },
];
const subverifierSolverCoupledCount = subverifierSources.filter(
  ({ name, src }) =>
    name === "smt.ts"
      ? src.includes("export const solveSmt") &&
        src.includes("export const THEORY_CERT_VERIFIERS")
      : [...src.matchAll(VERIFIER_SOLVER_IMPORT_RE)].length > 0
).length;
const subverifierKernelReexportWrappersCount = [
  symbolicTemporalSrc.includes(
    "export const checkSymbolicLivenessCertificate = checkSymbolicLivenessKernel"
  ),
  traceSrc.includes("export const checkTraceCertificate = checkTraceKernel"),
].filter(Boolean).length;
const coreSpecGeneratedFilesCount = coreSrcFiles.filter((rel) =>
  readText(`packages/core/src/${rel}`).startsWith("// Generated from specs/")
).length;
const coreHandwrittenHostFilesCount =
  coreSrcFiles.length - coreSpecGeneratedFilesCount;
const coreHostLocCeilingMatch =
  CORE_HOST_LOC_CEILING_RE.exec(outerHostPolicySrc);
const coreHostLocCeiling = coreHostLocCeilingMatch
  ? Number(coreHostLocCeilingMatch[1])
  : 0;
const coreHasTemporalScalarsetSymmetryGuard = temporalSrc.includes(
  "canonicalizeScalarsets"
);

const coreLicenseMatch = CORE_PKG_LICENSE_RE.exec(corePkgJson);
const coreLicense = coreLicenseMatch ? coreLicenseMatch[1] : "unknown";

const proofTsIsSpecGenerated = proofLogicSrc.startsWith(
  "// Generated from specs/proof.lion.json"
);
const proofTsHasWeakMapCapability = proofLogicSrc.includes(
  "const provedGoals = new WeakMap"
);
const coreHasExecutionMeter = sandboxSrc.includes(
  "export class ExecutionMeter"
);
const coreHasZsetWeightsEngine =
  weightsSrc.includes("stageOf") &&
  weightsSrc.includes("export interface Entry");
const modelHasFirstOnlySolverStep = modelSrc.includes(
  "firstOnly || (step.keeps.length === 0)"
);

const hasExactBigIntNumbers = EXACT_BIGINT_RE.test(exactSrc);
const hasInMemoryDatalogSmtProofKernel =
  proofPrimitivesCount >= 15 &&
  smtSrc.includes("solveSmt") &&
  satSrc.includes("checkRupCertificate") &&
  explainSrc.includes("whyGoal") &&
  envelopeSrc.includes("verifyProofEnvelope") &&
  cliAstCmdsSrc.includes("checkCertificateFile");

const hasWholeModelDatalogClosureCert = WHOLE_MODEL_CLOSURE_RE.test(
  `${proofLogicSrc}\n${verifySrc}\n${envelopeSrc}\n${explainSrc}`
);
const hasContractCheckerImplIdentity = IMPL_IDENTITY_RE.test(
  `${proofLogicSrc}\n${verifySrc}\n${envelopeSrc}`
);
const hasSolverFreeVerifierPackage =
  workspacePackages.includes("verify") ||
  (proofSolverImportsCount === 0 &&
    verifySolverImportsCount === 0 &&
    envelopeSolverImportsCount === 0 &&
    subverifierSolverCoupledCount === 0);
const hasOpaqueAdmissionAndCegar = OPAQUE_ADMISSION_RE.test(
  `${proofLogicSrc}\n${verifySrc}\n${evolutionSrc}\n${metaOptSrc}`
);
const hasPresentHeadPruningAndEarlyStop = PRESENT_HEAD_PRUNING_RE.test(
  `${compileSrc}\n${modelSrc}`
);
const hasPrepareOnceBudgetSurface = BUDGET_SURFACE_RE.test(
  `${solverSrc}\n${smtSrc}\n${compileSrc}`
);
const hasProllyColumnarBlockCodec = columnarSrc.includes("isColumnarBlockV2");
const hasPreparedBinaryDatalogAndDenseCert = DENSE_CERT_CODEC_RE.test(
  `${proofLogicSrc}\n${envelopeSrc}\n${verifySrc}\n${compileSrc}\n${modelSrc}`
);
const hasPairedAlternatingAbAndStudentT =
  pairedKernelSrc.includes("alternatingSideForSlot") &&
  benchSrc.includes("computeStudentTLcb");
const hasHardwareInstructionCounterGate = HARDWARE_COUNTER_RE.test(
  `${benchSrc}\n${pairedKernelSrc}`
);
const hasSelfNoiseAaCalibration = SELF_NOISE_AA_RE.test(
  `${benchSrc}\n${pairedKernelSrc}`
);
const hasNegativeControlBenchTier = NEGATIVE_CONTROL_RE.test(
  `${benchSrc}\n${pairedKernelSrc}`
);
const hasZeroAllocHotLoopGate = ZERO_ALLOC_TEST_RE.test(
  `${benchSrc}\n${modelSrc}\n${solverSrc}`
);

const coreNativeOrAgplFiles = coreSrcFiles.filter((rel) => {
  const txt = readText(`packages/core/src/${rel}`);
  return CORE_NATIVE_DAEMON_RE.test(txt);
});

const lines = [
  `# Lion Ergodis host audit (commit ${head}, @lionlang/core ${coreVersion})`,
  "",
  "1. CORE SOLVER, PROOF KERNEL & TRUST-BOUNDARY AUDIT",
  `workspace_packages_count=${workspacePackages.length}`,
  `workspace_packages=${workspacePackages.join(",")}`,
  `core_non_test_ts_files=${coreSrcFiles.length}`,
  `core_spec_generated_ts_files=${coreSpecGeneratedFilesCount}`,
  `core_handwritten_host_ts_files=${coreHandwrittenHostFilesCount}`,
  `core_host_loc_ceiling=${coreHostLocCeiling}`,
  `core_logic_ts_files=${coreLogicFiles.length}`,
  `core_logic_kernel_files=${coreLogicKernelFiles.length}`,
  `core_license=${coreLicense}`,
  `core_proof_module_primitives=${proofPrimitivesCount}`,
  `core_kinded_proof_verifiers_literal=${kindedVerifiersLiteralCount}`,
  `core_theory_cert_verifiers=${theoryCertVerifiersCount}`,
  `core_kinded_proof_verifiers_total=${kindedVerifiersTotalCount}`,
  `core_proof_ts_is_spec_generated=${proofTsIsSpecGenerated}`,
  `core_proof_ts_has_weakmap_capability=${proofTsHasWeakMapCapability}`,
  `core_proof_ts_has_module_load_prover_registration=${proofHasModuleLoadProverRegistration}`,
  `core_proof_ts_solver_imports=${proofSolverImportsCount}`,
  `core_verify_ts_solver_imports=${verifySolverImportsCount}`,
  `core_envelope_ts_solver_imports=${envelopeSolverImportsCount}`,
  `core_subverifier_modules_with_solver_imports=${subverifierSolverCoupledCount}`,
  `core_subverifier_kernel_reexport_wrappers=${subverifierKernelReexportWrappersCount}`,
  `core_has_exact_bigint_numbers=${hasExactBigIntNumbers}`,
  `core_has_execution_meter=${coreHasExecutionMeter}`,
  `core_has_zset_weights_engine=${coreHasZsetWeightsEngine}`,
  `core_has_temporal_scalarset_symmetry_guard=${coreHasTemporalScalarsetSymmetryGuard}`,
  `core_has_in_memory_datalog_smt_proof_kernel=${hasInMemoryDatalogSmtProofKernel}`,
  `core_has_solver_free_verifier_package=${hasSolverFreeVerifierPackage}`,
  `core_native_daemon_or_agpl_files=${coreNativeOrAgplFiles.length}`,
  "",
  "2. DATALOG CLOSURE, PRESENT-HEAD PRUNING & BINARY CODEC AUDIT",
  `core_model_ts_has_first_only_solver_step=${modelHasFirstOnlySolverStep}`,
  `has_whole_model_datalog_closure_certificate=${hasWholeModelDatalogClosureCert}`,
  `has_contract_and_checker_implementation_identity=${hasContractCheckerImplIdentity}`,
  `has_present_head_pruning_and_early_stop=${hasPresentHeadPruningAndEarlyStop}`,
  `has_prolly_columnar_block_codec=${hasProllyColumnarBlockCodec}`,
  `has_prepared_binary_datalog_and_dense_cert_codec=${hasPreparedBinaryDatalogAndDenseCert}`,
  "",
  "3. SCOPED ADMISSION, CEGAR & BUDGET SURFACE AUDIT",
  `has_opaque_admission_and_cegar_verifier_loop=${hasOpaqueAdmissionAndCegar}`,
  `has_prepare_once_budget_surface_compiler=${hasPrepareOnceBudgetSurface}`,
  "",
  "4. BENCHMARKING & PERFORMANCE ENGINEERING AUDIT",
  `has_paired_alternating_ab_and_student_t=${hasPairedAlternatingAbAndStudentT}`,
  `has_hardware_instruction_counter_gate=${hasHardwareInstructionCounterGate}`,
  `has_baseline_self_noise_aa_calibration=${hasSelfNoiseAaCalibration}`,
  `has_predicted_negative_control_bench_tier=${hasNegativeControlBenchTier}`,
  `has_zero_alloc_hot_loop_regression_gate=${hasZeroAllocHotLoopGate}`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-weif-20261208-v3.txt",
  `${lines.join("\n")}\n`
);
