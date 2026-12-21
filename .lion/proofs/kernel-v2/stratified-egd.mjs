// StratifiedEgdWfs (Option A + Two-Mode Normalization) Lean 4.21.0 replay and adversarial mutation harness.
// Compiles StratifiedEgdWfs.lean against its kernel-v2 dependency spine, verifies
// zero sorryAx / Classical.choice / ofReduceBool / trustCompiler across all 34
// theorems, and rejects 10 targeted adversarial Lean mutations proving every
// soundness guard is load-bearing.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const base = ".lion/proofs/kernel-v2";
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const read = (p) => readFileSync(p, "utf8");
const run = (cmd, args, extraEnv = env) =>
  execFileSync(cmd, args, { encoding: "utf8", env: extraEnv });

ok(run("lean", ["--version"]).includes("version 4.21.0,"));

const leanDeps = [
  ".lion/proofs/unified/Core.lean",
  `${base}/Fiber.lean`,
  `${base}/Bilattice.lean`,
  `${base}/Evidence.lean`,
  `${base}/Temporal.lean`,
  `${base}/Fairness.lean`,
  `${base}/Refinement.lean`,
  `${base}/ChaseEUF.lean`,
  `${base}/DeBruijnKernel.lean`,
];
const targetFile = `${base}/StratifiedEgdWfs.lean`;

const directory = mkdtempSync(join(tmpdir(), "lion-stratified-egd-"));
const leanEnv = { ...env, LEAN_PATH: directory };

try {
  for (const file of leanDeps) {
    const name = basename(file, ".lean");
    run("lean", ["-o", join(directory, `${name}.olean`), file], leanEnv);
  }
  const out = run(
    "lean",
    ["-o", join(directory, "StratifiedEgdWfs.olean"), targetFile],
    leanEnv
  ).trim();
  const lines = out ? out.split("\n") : [];
  for (const line of lines) {
    ok(!line.includes("sorryAx"), `Unexpected sorryAx: ${line}`);
    ok(
      !line.includes("Classical.choice"),
      `Unexpected Classical.choice: ${line}`
    );
    ok(!line.includes("Lean.ofReduceBool"), `Unexpected ofReduceBool: ${line}`);
    ok(
      !line.includes("Lean.trustCompiler"),
      `Unexpected trustCompiler: ${line}`
    );
  }
  const expectedTheorems = [
    "occurs_check_unsat",
    "conservative_ground_cong",
    "lower_strata_unique_model",
    "safe_seed_sound",
    "safe_seed_conflict_unsat",
    "dead_rel_empty_in_models",
    "hi_step_bounds_model",
    "alternation_bounds_sound",
    "partialExpand_monotone",
    "wfs_cert_egd_sound",
    "optionA_sound",
    "hasCycle_perm_taut_invariant",
    "hasCycle_add_tautology",
    "Controls.repro1Model_consistent",
    "Controls.naive_cyclic_suppression_unsound",
    "Controls.optionA_repro1_detects_cycle_and_fails_closed",
    "Controls.repro2_safe_seed_derives_ok_and_blocks_cycle",
    "groundExpand_monotone",
    "groundExpand_isGround",
    "groundExpand_sound",
    "groundExpand_unique_of_consistent",
    "partialExpand_self",
    "partialExpand_sound",
    "groundExpand_sub_partialExpand",
    "partialExpand_ground_iff_groundExpand",
    "hi_step_bounds_model_twoMode",
    "alternation_bounds_sound_twoMode",
    "safe_seed_sound_twoMode",
    "optionA_sound_twoMode",
    "TwoModeControls.repro2GModel_consistent",
    "TwoModeControls.repro2G_keepSelf_false_unsound",
    "TwoModeControls.twoMode_repro2G_sound",
    "TwoModeControls.twoMode_extensional_groundExpand_unique",
    "TwoModeControls.twoMode_skolemEq_partialExpand_sound",
  ];
  for (const sym of expectedTheorems) {
    ok(
      lines.some((l) => l.includes(`Lion.KernelV2.StratifiedEgdWfs.${sym}`)),
      `Missing #print axioms output for ${sym}`
    );
  }

  function rejectMutation(original, replacement, label) {
    const src = read(targetFile);
    const mutant = src.replace(original, replacement);
    ok(src !== mutant, `Mutation target not found (${label})`);
    const r = spawnSync("lean", ["--stdin"], {
      input: mutant,
      env: leanEnv,
      encoding: "utf8",
    });
    equal(
      r.status,
      1,
      `Expected Lean to reject mutation ${label}, got status ${r.status}`
    );
    const diag = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    ok(
      !diag.includes("unexpected token"),
      `Mutation ${label} caused syntax error instead of proof failure:\n${diag}`
    );
    return { label, rejected: true };
  }

  const mutations = [
    rejectMutation(
      "  hasRank : ∃ rank : D → Nat, ∀ f (ds : List D) d, d ∈ ds → rank d < rank (I.fnVal f ds)",
      "  hasRank : ∃ rank : D → Nat, ∀ f (ds : List D) d, d ∈ ds → rank d ≤ rank (I.fnVal f ds)",
      "finiteTree_weakens_strict_rank_to_le"
    ),
    rejectMutation(
      "  rule_neg_bound : ∀ r, r ∈ P.rules → relStratum (P.atomRel r.head) < egdStratum →\n    ∀ n, n ∈ r.negBody → n < P.bound ∧ relStratum (P.atomRel n) < relStratum (P.atomRel r.head)",
      "  rule_neg_bound : ∀ r, r ∈ P.rules → relStratum (P.atomRel r.head) < egdStratum →\n    ∀ n, n ∈ r.negBody → n < P.bound ∧ relStratum (P.atomRel n) ≤ relStratum (P.atomRel r.head)",
      "stratified_allows_same_stratum_neg"
    ),
    rejectMutation(
      "      (∀ n, n ∈ r.negBody → n < P.bound ∧ relStratum (P.atomRel n) < egdStratum ∧ hiPre n = false) →",
      "      (∀ n, n ∈ r.negBody → n < P.bound ∧ relStratum (P.atomRel n) < egdStratum ∧ True) →",
      "safeSeed_drops_hiPre_false_guard"
    ),
    rejectMutation(
      "  | .failClosed => Bel.U",
      "  | .failClosed => Bel.T",
      "optionATruth_failClosed_claims_true"
    ),
    rejectMutation(
      "  | .failClosed => false",
      "  | .failClosed => true",
      "optionACanCert_failClosed_emits_cert"
    ),
    rejectMutation(
      "    (hNoBase : ∀ a, a < P.bound → P.atomRel a = rel → P.base a = false)",
      "    (hNoBase : True)",
      "deadRel_drops_base_free_guard"
    ),
    rejectMutation(
      "  | .skolem r args => .skolem r args :: norm r",
      "  | .skolem r args => match norm r with | [] => [.skolem r args] | ns => ns",
      "partialExpand_drops_keepSelf"
    ),
    rejectMutation(
      "  | .skolem r _ => gnorm r",
      "  | .skolem r args => .skolem r args :: gnorm r",
      "groundExpand_allows_skolem_output"
    ),
    rejectMutation(
      "  opaque_reads_intensional : ∀ o, o ∈ opaqueRules →\n    ∀ p, p ∈ o.posBody → p < baseProg.bound ∧ isIntensional (baseProg.atomRel p) = true",
      "  opaque_reads_intensional : ∀ o, o ∈ opaqueRules →\n    ∀ p, p ∈ o.posBody → p < baseProg.bound ∧ True",
      "twoMode_drops_opaque_intensional_guard"
    ),
    rejectMutation(
      "  | .failClosed _ => Bel.U",
      "  | .failClosed .budgetOverflow => Bel.T\n  | .failClosed _ => Bel.U",
      "twoMode_failClosed_budget_claims_true"
    ),
  ];

  console.log(
    JSON.stringify({
      ok: true,
      module: "Lion.KernelV2.StratifiedEgdWfs",
      theorems: expectedTheorems.length,
      zeroSorry: true,
      zeroClassicalChoice: true,
      mutationsRejected: mutations.length,
    })
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
