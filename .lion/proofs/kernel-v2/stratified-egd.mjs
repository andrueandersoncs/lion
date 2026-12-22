// StratifiedEgdWfs (Option A + Mode-1 / 3-Valued Opaque WFS+EGD) Lean 4.21.0 replay and adversarial mutation harness.
// Compiles StratifiedEgdWfs.lean against its kernel-v2 dependency spine, enforces a
// strict axiom allowlist ({propext, Quot.sound} only — zero sorryAx, Classical.choice,
// ofReduceBool, ofReduceNat, trustCompiler, or custom axioms) across all 57 theorems,
// and rejects 20 targeted adversarial Lean mutations proving every soundness guard is load-bearing.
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
  const normalizedOut = out.replaceAll(/\n\s+/gu, " ");
  const lines = normalizedOut ? normalizedOut.split("\n") : [];
  const allowedAxioms = new Set(["propext", "Quot.sound"]);
  for (const line of lines) {
    if (line.includes("does not depend on any axioms")) {
      continue;
    }
    const m = /depends on axioms:\s*\[([^\]]*)\]/u.exec(line);
    ok(m !== null, `Unexpected Lean output line: ${line}`);
    const axioms = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const ax of axioms) {
      ok(
        allowedAxioms.has(ax),
        `Forbidden axiom '${ax}' (allowlist: propext, Quot.sound): ${line}`
      );
    }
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
    "skolem_reuse_sound_of_pos_subset",
    "groundNormalizeEnv_sound",
    "groundNormalizeEnv_isGround",
    "groundNormalizeEnv_unique_of_consistent",
    "groundNormalizeEnv_monotone",
    "groundNormalizeEnv_functional_consistency",
    "opaqueWhenLo_monotone",
    "opaqueWhenHi_antitone",
    "opaqueWhenLo_sound",
    "opaqueWhenHi_sound",
    "opaqueBindLo_sound",
    "hi_step_bounds_model_opaque",
    "alternation_bounds_sound_opaque",
    "safe_seed_sound_opaque",
    "optionA_opaque_sound",
    "OpaqueControls.cartesian_functional_consistency_broken_vs_groundNormalizeEnv",
    "OpaqueControls.blocker1_capEnv_stratification_control",
    "OpaqueControls.t8_antimonotone_when_control",
    "OpaqueControls.blocker1_ground_capEnv_control",
    "OpaqueControls.unresolved_bind_bomb_and_repro2G_control",
    "opaqueBelModel_wfsModel",
    "wfs_cert_opaque_sound",
    "OpaqueControls.t8_opaque_world_blocks_forged_bad_cert",
    "schema_optionA_sound",
    "never_drop_hi_preserves_schema_soundness",
    "deferred_hi_opaque_world_sound",
    "hiNoOA_subset_hiFull_sound",
    "SchemaControls.schema_drop_hi_unsound_vs_never_drop",
    "SchemaControls.oa_schema_collision_vs_non_oa_schema_error",
    "evalNorm_catch_preserves_abort",
    "evalNorm_ground_result",
    "evalNorm_monotone",
    "runtimeWhen_monotone_antitone",
    "evalNorm_sound_in_models",
    "all_when_above_egd_stratified",
    "RuntimeNormControls.vhole_bypass_unsound_vs_normVal",
    "RuntimeNormControls.dynSynth_catch_and_strat_control",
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
      "  | .skolem r args => gnorm r args",
      "  | .skolem r args => .skolem r args :: gnorm r args",
      "groundExpand_allows_skolem_output"
    ),
    rejectMutation(
      "    (hSub : ∀ eq, eq ∈ E_pos → eq ∈ firedEgds P M)",
      "    (hSub : True)",
      "skolemReuse_drops_pos_subset_guard"
    ),
    rejectMutation(
      "def opaqueWhenLo (pred : List FTerm → Bool)\n    (gnorm : Nat → List FTerm → List FTerm) (env : List FTerm) : Bool :=\n  match groundNormalizeEnv gnorm env with\n  | some g => pred g\n  | none => false",
      "def opaqueWhenLo (pred : List FTerm → Bool)\n    (gnorm : Nat → List FTerm → List FTerm) (env : List FTerm) : Bool :=\n  match groundNormalizeEnv gnorm env with\n  | some g => pred g\n  | none => true",
      "opaqueWhenLo_claims_true_when_unresolved"
    ),
    rejectMutation(
      "def opaqueWhenHi (pred : List FTerm → Bool)\n    (gnormLo : Nat → List FTerm → List FTerm) (env : List FTerm) : Bool :=\n  match groundNormalizeEnv gnormLo env with\n  | some g => pred g\n  | none => true",
      "def opaqueWhenHi (pred : List FTerm → Bool)\n    (gnormLo : Nat → List FTerm → List FTerm) (env : List FTerm) : Bool :=\n  match groundNormalizeEnv gnormLo env with\n  | some g => pred g\n  | none => false",
      "opaqueWhenHi_claims_false_when_unresolved"
    ),
    rejectMutation(
      "  when_above_egd : ∀ w, w ∈ P.whenRules → w.env ≠ [] →\n    egdStratum ≤ relStratum (P.baseProg.atomRel w.head)",
      "  when_above_egd : ∀ w, w ∈ P.whenRules → w.env ≠ [] → True",
      "opaqueStratified_drops_when_above_egd_guard"
    ),
    rejectMutation(
      "  | .failClosed _ => Bel.U",
      "  | .failClosed .unresolvedOpaqueBind => Bel.T\n  | .failClosed _ => Bel.U",
      "opaqueTruth_unresolvedBind_claims_true"
    ),
    rejectMutation(
      "  liar_mem : GroundRule.mk u [] [u] ∈ w.rules",
      "  liar_mem : True",
      "opaqueWorldEmbed_drops_liar_sentinel"
    ),
    rejectMutation(
      "    ⟨3, [0], [2]⟩,\n    ⟨2, [0], [4]⟩,\n    ⟨1, [0], [2]⟩,\n    ⟨4, [], [4]⟩",
      "    ⟨3, [0], [2]⟩,\n    ⟨1, [0], [2]⟩,\n    ⟨4, [], [4]⟩",
      "t8OpaqueWorld_drops_overApprox_obs_rule"
    ),
    rejectMutation(
      "  | .schemaError => false",
      "  | .schemaError => true",
      "schemaCanCert_allows_schemaError"
    ),
    rejectMutation(
      "    (hU : u ∈ rd.negBody) :",
      "    (hU : True) :",
      "deferred_hi_drops_u_guard"
    ),
    rejectMutation(
      "      opaqueWhenLo w.pred (no.gnormOf Elo) w.env = true →\n      HiNoOAAtom P no lo Elo w.head",
      "      opaqueWhenHi w.pred (no.gnormOf Elo) w.env = true →\n      HiNoOAAtom P no lo Elo w.head",
      "hiNoOA_claims_unresolved_when_true"
    ),
    rejectMutation(
      "  if hasHoleTerm isHole t then .abort .unresolved\n  else\n    match groundNormalizeTerm gnorm t with",
      "  if false then .abort .unresolved\n  else\n    match groundNormalizeTerm gnorm t with",
      "normVal_skips_hole_check"
    ),
    rejectMutation(
      "  | .catchErr body handler =>\n    match evalNorm isHole gnorm env body with\n    | .ok v => .ok v\n    | .err => evalNorm isHole gnorm env handler\n    | .abort a => .abort a",
      "  | .catchErr body handler =>\n    match evalNorm isHole gnorm env body with\n    | .ok v => .ok v\n    | .err => evalNorm isHole gnorm env handler\n    | .abort _ => evalNorm isHole gnorm env handler",
      "evalNorm_catch_swallows_abort"
    ),
    rejectMutation(
      "      | .ground pg =>\n        if ftermEqB sv pg then evalNorm isHole gnorm env onMatch\n        else evalNorm isHole gnorm env onMiss\n      | .abort a => .abort a",
      "      | .ground pg =>\n        if ftermEqB sv pg then evalNorm isHole gnorm env onMatch\n        else evalNorm isHole gnorm env onMiss\n      | .abort _ => evalNorm isHole gnorm env onMiss",
      "evalNorm_matchQuote_falls_through_on_abort"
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
