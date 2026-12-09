// Live host audit of Lion's proof primitives, lazy delay/force promises,
// refinement/transport/BMC/EUF engines, and fixed-point semantics against
// Haniel Ulises's coinduction & bisimulation on greatest fixed points.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const countLines = (text) =>
  text.length === 0
    ? 0
    : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

const PROOF_KEY_RE = /"proof\/([a-z0-9?-]+)":/g;
const KINDED_VERIFIER_RE =
  /const KINDED_PROOF_VERIFIERS[\s\S]*?=\s*\{([\s\S]*?)\};/;
const VERIFIER_ENTRY_RE = /"([a-z0-9-]+)":/g;
const INDUCTION_BASIS_RE = /basis === "([a-z]+)"/g;
const COINDUCTION_BASIS_RE =
  /coinduct(?:ion|ive)Basis|basis === "(coinduct[a-z-]*|bisim[a-z-]*)"/g;
const IMPURE_FORMS_RE = /const IMPURE_FORMS = new Set\(\[([^\]]+)\]\);/;
const BISIM_RE = /bisim|coinduct|CoFix|codata/i;
const BIDIR_BISIM_RE = /bisim|bidirectional|coinduct|greatestFix/i;
const EQ_UPTO_RE = /eq_upto|eqUpto|observationalRefut/i;
const BISIM_TRANSPORT_RE = /bisim|quotient/i;
const UPTO_CONGRUENCE_RE = /upToCongruence|upto.*bisim|bisim.*upto/i;
const COFIX_OPS_RE = /fmap.*zip.*every|CoFix/i;
const POSITIVE_COFIX_RE = /CoInductive|CoFixpoint|guardedness/i;
const COIND_ETA_RE = /coinductiveEta|etaEqual/i;

const collectNonTestTsFiles = (dirPath) => {
  if (!existsSync(dirPath)) {
    return [];
  }
  const out = [];
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "tests" && entry.name !== "__tests__") {
          stack.push(full);
        }
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts")
      ) {
        out.push(full);
      }
    }
  }
  return out.sort();
};

const { commit: head, coreVersion } = probeHeader(REPO);

const arityTestSrc = readText("packages/core/src/modules/tests/arity.test.ts");
const proofModSrc = readText("packages/core/src/modules/proof.ts");
const proofSrc = readText("packages/core/src/logic/proof.ts");
const proofKernelSrc = readText("packages/core/src/logic/proof-kernel.ts");
const temporalSrc = readText("packages/core/src/logic/temporal.ts");
const symTemporalSrc = readText("packages/core/src/logic/symbolic-temporal.ts");
const bmcSrc = readText("packages/core/src/logic/bmc.ts");
const transportSrc = readText("packages/core/src/logic/transport.ts");
const eufSrc = readText("packages/core/src/logic/euf.ts");
const simpSrc = readText("packages/core/src/logic/simp.ts");
const delaySrc = readText(
  "packages/core/src/evaluation/special-forms/delay.ts"
);
const inductionSrc = readText("packages/core/src/logic/induction.ts");
const fitSrc = readText("packages/core/src/logic/fit.ts");
const strataSrc = readText("packages/core/src/logic/strata.ts");
const verifySrc = readText("packages/core/src/logic/verify.ts");
const verifyKernelSrc = readText("packages/core/src/logic/verify-kernel.ts");
const termsSrc = readText("packages/core/src/logic/terms.ts");
const symbolsSrc = readText("packages/core/src/logic/symbols.ts");

// 1. Enumerate proof/* surface, kernel verifiers, induction & coinduction bases
const proofPrimitives = [...arityTestSrc.matchAll(PROOF_KEY_RE)].map(
  (m) => `proof/${m[1]}`
);
const kindedBlockMatch = KINDED_VERIFIER_RE.exec(proofSrc);
const kindedVerifierNames = kindedBlockMatch
  ? [...kindedBlockMatch[1].matchAll(VERIFIER_ENTRY_RE)].map((m) => m[1])
  : [];
const inductionBases = [...proofKernelSrc.matchAll(INDUCTION_BASIS_RE)].map(
  (m) => m[1]
);
const coinductionBases = [
  ...new Set(
    [
      ...`${proofKernelSrc}\n${inductionSrc}`.matchAll(COINDUCTION_BASIS_RE),
    ].map((m) => m[1] ?? m[0])
  ),
];

const impureMatch = IMPURE_FORMS_RE.exec(inductionSrc);
const impureFormsList = impureMatch
  ? impureMatch[1]
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, ""))
      .filter(Boolean)
  : [];
const delayInImpureForms = impureFormsList.includes("delay");

// 2. Scan all core non-test TS files for bisimulation / coinduction modules
const coreFiles = collectNonTestTsFiles(join(REPO, "packages/core/src"));
let coreBisimFilesCount = 0;
for (const file of coreFiles) {
  const txt = readFileSync(file, "utf8");
  if (BISIM_RE.test(txt)) {
    coreBisimFilesCount += 1;
  }
}

// 3. Scan examples & specs for any existing Datalog bisimulation or CoFix helper
const exampleDir = join(REPO, "packages/examples");
const exampleFiles = existsSync(exampleDir)
  ? readdirSync(exampleDir).filter(
      (f) => f.endsWith(".json") || f.endsWith(".ts")
    )
  : [];
let exampleBisimFilesCount = 0;
for (const f of exampleFiles) {
  const txt = readText(join("packages/examples", f));
  if (BISIM_RE.test(txt)) {
    exampleBisimFilesCount += 1;
  }
}

// 4. Concrete Lion runtime, ceiling, and policy checks
const temporalTsLoc = countLines(temporalSrc);
const symbolicTemporalTsLoc = countLines(symTemporalSrc);
const delayToJsonReturnsUndefined =
  delaySrc.includes("toJSON()") && delaySrc.includes("return undefined;");
const delayHasReentrancyGuard =
  delaySrc.includes("this.running") &&
  delaySrc.includes("forced while it was being forced");
const delayIsOpaquePromiseInSymbols =
  symbolsSrc.includes("value instanceof Delayed") &&
  symbolsSrc.includes('"promise"');
const sameValueUsesObjectIsForNonGround =
  termsSrc.includes("isGroundValue(a) && isGroundValue(b)") &&
  termsSrc.includes("Object.is(a, b)");
const hasSymmetryEquivarianceVerifier =
  temporalSrc.includes("makeSymmetryVerifier") &&
  temporalSrc.includes('"safety only"');
const verifyKernelForbidsFuzzedProven =
  verifyKernelSrc.includes("verdictCode === 4") &&
  verifyKernelSrc.includes("meetsRequireProven");

// 5. Boolean capability checks
const hasOneWayRefines =
  temporalSrc.includes("export const proveRefinement") &&
  symTemporalSrc.includes("export const proveSymbolicRefinement");
const hasBmcAndInvariant =
  bmcSrc.includes("export const proveBoundedModelCheck") &&
  bmcSrc.includes("export const proveInductiveInvariant");
const hasMemoizedDelayForce =
  delaySrc.includes("export class Delayed") &&
  delaySrc.includes("export const compileDelay");
const hasEufAndSimp =
  eufSrc.includes("export interface CongruenceCertificate") &&
  simpSrc.length > 0;
const hasTransportRefinementAndBijection =
  transportSrc.includes("transportViaRefinement") &&
  transportSrc.includes("transportViaEquivalence");
const hasGraduatedVerify =
  verifySrc.includes("export const verifyFunction") &&
  verifySrc.includes("meetsRequireProven");
const hasStratifiedLfpDatalogAndSchemas =
  strataSrc.includes("wellFounded") && fitSrc.includes("readonly open");

const hasProofBisim =
  proofModSrc.includes("bisim") || proofPrimitives.includes("proof/bisim");
const hasBidirectionalBisimInRefines = BIDIR_BISIM_RE.test(
  `${temporalSrc}\n${symTemporalSrc}`
);
const hasEqUptoObservationalRefuter = EQ_UPTO_RE.test(
  `${bmcSrc}\n${verifySrc}\n${delaySrc}`
);
const hasBisimulationTransport = BISIM_TRANSPORT_RE.test(transportSrc);
const hasUptoCongruenceBisim = UPTO_CONGRUENCE_RE.test(
  `${eufSrc}\n${simpSrc}\n${temporalSrc}`
);
const hasCofixFunctorOps = COFIX_OPS_RE.test(
  `${delaySrc}\n${proofModSrc}\n${fitSrc}`
);
const hasCoinductiveEtaEquality = COIND_ETA_RE.test(
  `${delaySrc}\n${termsSrc}\n${symbolsSrc}`
);
const hasPositiveCofixTypeSystem = POSITIVE_COFIX_RE.test(
  `${fitSrc}\n${inductionSrc}\n${proofKernelSrc}`
);

const lines = [
  `Lion Coinduction & Bisimulation Host Audit — HEAD ${head} (@lionlang/core@${coreVersion})`,
  "",
  "== Section 1: Core Proof, Ceiling & Fixed-Point Surface",
  `core_non_test_ts_files=${coreFiles.length}`,
  `temporal_ts_loc=${temporalTsLoc}`,
  `symbolic_temporal_ts_loc=${symbolicTemporalTsLoc}`,
  `proof_primitives_count=${proofPrimitives.length}`,
  `proof_primitives=${proofPrimitives.join(",")}`,
  `kinded_proof_verifiers_count=${kindedVerifierNames.length}`,
  `kinded_proof_verifiers=${kindedVerifierNames.join(",")}`,
  `induction_bases_count=${inductionBases.length}`,
  `induction_bases=${inductionBases.join(",")}`,
  `coinduction_bases_count=${coinductionBases.length}`,
  `core_bisim_or_coinduction_files=${coreBisimFilesCount}`,
  `example_bisim_or_cofix_files=${exampleBisimFilesCount}`,
  "",
  "== Section 2: Existing Lion Capabilities & Runtime Semantics Relevant to Coinduction",
  `has_one_way_proof_refines=${hasOneWayRefines}`,
  `has_bmc_and_inductive_invariant=${hasBmcAndInvariant}`,
  `has_memoized_delay_force=${hasMemoizedDelayForce}`,
  `delay_tojson_returns_undefined=${delayToJsonReturnsUndefined}`,
  `delay_has_reentrancy_guard=${delayHasReentrancyGuard}`,
  `delay_is_opaque_promise_in_symbols=${delayIsOpaquePromiseInSymbols}`,
  `same_value_uses_object_is_for_non_ground=${sameValueUsesObjectIsForNonGround}`,
  `has_symmetry_equivariance_verifier=${hasSymmetryEquivarianceVerifier}`,
  `verify_kernel_forbids_fuzzed_proven=${verifyKernelForbidsFuzzedProven}`,
  `has_euf_congruence_and_simp=${hasEufAndSimp}`,
  `has_transport_refinement_and_bijection=${hasTransportRefinementAndBijection}`,
  `has_graduated_proof_verify=${hasGraduatedVerify}`,
  `has_stratified_lfp_datalog_and_schemas=${hasStratifiedLfpDatalogAndSchemas}`,
  `delay_in_induction_impure_forms=${delayInImpureForms}`,
  `impure_forms_count=${impureFormsList.length}`,
  "",
  "== Section 3: Live Gaps Relative to Haniel Ulises Coinduction & Bisimulation",
  `has_proof_bisim=${hasProofBisim}`,
  `has_bidirectional_bisim_in_refines=${hasBidirectionalBisimInRefines}`,
  `has_eq_upto_observational_refuter=${hasEqUptoObservationalRefuter}`,
  `has_bisimulation_transport=${hasBisimulationTransport}`,
  `has_upto_congruence_bisim=${hasUptoCongruenceBisim}`,
  `has_cofix_functor_ops=${hasCofixFunctorOps}`,
  `has_coinductive_eta_equality=${hasCoinductiveEtaEquality}`,
  `has_positive_cofix_type_system=${hasPositiveCofixTypeSystem}`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-huox-20261208.txt",
  `${lines.join("\n")}\n`
);
