// W8 (Uncertainty) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles Uncertainty.lean (plus its transitive kernel-v2 imports) with
// `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// Uncertainty.lean), and verifies 13 targeted adversarial semantic mutations are rejected.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const KERNEL_V2_DIR = ".lion/proofs/kernel-v2";
const AUDIT_ENV_REL = `${KERNEL_V2_DIR}/audit_env.lean`;
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const run = (cmd, args, extraEnv = env) =>
  execFileSync(cmd, args, {
    encoding: "utf8",
    env: extraEnv,
    maxBuffer: 32 * 1024 * 1024,
  });

const leanVer = run("lean", ["--version"]);
ok(
  leanVer.includes("version 4.21.0,"),
  `Expected Lean 4.21.0, got: ${leanVer}`
);

const modules = [
  {
    leanFile: "Core.lean",
    module: "Core",
    relPath: ".lion/proofs/unified/Core.lean",
  },
  {
    leanFile: "Effect.lean",
    module: "Effect",
    relPath: `${KERNEL_V2_DIR}/Effect.lean`,
  },
  {
    leanFile: "Bilattice.lean",
    module: "Bilattice",
    relPath: `${KERNEL_V2_DIR}/Bilattice.lean`,
  },
  {
    leanFile: "CalmZSet.lean",
    module: "CalmZSet",
    relPath: `${KERNEL_V2_DIR}/CalmZSet.lean`,
  },
  {
    leanFile: "CanonicalData.lean",
    module: "CanonicalData",
    relPath: `${KERNEL_V2_DIR}/CanonicalData.lean`,
  },
  {
    leanFile: "Uncertainty.lean",
    module: "Uncertainty",
    relPath: `${KERNEL_V2_DIR}/Uncertainty.lean`,
  },
];

const theorems = [
  "ceilDiv_mul_ge",
  "ceilDiv_le_of_le_mul",
  "conformalRank_le_succ",
  "conformalRank_mono_alpha",
  "isort_sorted",
  "isort_length",
  "isort_count_le",
  "isort_count_lt",
  "conformal_threshold_covers_rank",
  "sorted_le_getD_iff_countLt",
  "kthOrderStat_mono",
  "loo_threshold_iff_pooled",
  "splitConformal_finite_sample_coverage",
  "conformal_monotone_in_alpha",
  "conformal_perm_invariant",
  "ttBefore_consistent",
  "ttBefore_T_iff",
  "ttBefore_F_iff",
  "ttBefore_U_iff",
  "ttBefore_T_implies_real_lt",
  "ttBefore_F_implies_real_gt",
  "ttBefore_U_witnesses_both_orders",
  "ttBefore_U_strict_overlap_witnesses",
  "ttCommitWait_guarantees_T",
  "ttBefore_transitive_T",
  "ttBefore_irrefl_T",
  "ttBefore_monoK",
  "ttBefore_certifies_iff",
  "QPos.equiv_refl",
  "QPos.equiv_symm",
  "QPos.equiv_trans",
  "QPos.le_refl",
  "QPos.le_trans",
  "QPos.zero_le",
  "QPos.le_add_left",
  "QPos.le_add_right",
  "QPos.add_congr",
  "QPos.mul_congr",
  "QPos.add_comm",
  "QPos.add_assoc",
  "QPos.zero_add",
  "QPos.mul_comm",
  "QPos.mul_assoc",
  "QPos.one_mul",
  "QPos.zero_mul",
  "QPos.left_distrib",
  "QPos.divPos_add",
  "QPos.divPos_self",
  "QPos.divPos_le_one",
  "QPos.divPos_mul_cancel",
  "QPos.toQRat_preserves_ops",
  "Tropical.min_comm",
  "Tropical.min_assoc",
  "Tropical.add_comm",
  "Tropical.add_assoc",
  "Tropical.left_distrib",
  "KSemiring.right_distrib",
  "KSemiring.mul_zero",
  "KSemiring.add_zero",
  "KSemiring.mul_one",
  "kJoin_distrib_kUnion",
  "kJoin_distrib_kUnion_right",
  "kRelNat_bridge_calmZSet",
  "kHom_preserves_eval",
  "qPosSum_map_divPos",
  "bayesPosterior_some_of_pos",
  "bayesPosterior_sum_one",
  "bayesPosterior_in_unit_interval",
  "bayesPosterior_bayes_law",
  "bayesPosterior_zero_evidence_none",
  "bayesCertainty_zero_evidence_U",
  "Controls.uncalibrated_raw_quantile_misses_coverage",
  "Controls.raw_ceil_without_plus_one_misses_coverage",
  "Controls.midpoint_clock_violates_causality",
  "Controls.zero_evidence_bayes_cannot_normalize",
  "Controls.non_distributive_semiring_breaks_join_union",
  "Controls.inverted_interval_empty_and_vacuous",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w8-uncertainty-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "Uncertainty"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "Uncertainty") {
      for (const forbidden of [
        "sorryAx",
        "Lean.ofReduceBool",
        "Lean.ofReduceNat",
        "Lean.trustCompiler",
        "Classical.choice",
        "warning:",
      ]) {
        ok(
          !out.includes(forbidden),
          `Forbidden diagnostic/axiom '${forbidden}' in ${m.relPath}:\n${out}`
        );
      }
      ok(out.trim() === "", `Unexpected output from ${m.relPath}:\n${out}`);
    }
  }

  const manifestPath = join(directory, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      checks: theorems.map((theorem) => ({
        leanFiles: ["Uncertainty.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["Uncertainty.lean"],
    })
  );

  const auditRaw = run(
    "lean",
    ["--run", AUDIT_ENV_REL, manifestPath],
    leanEnv
  ).trim();
  const auditOut = JSON.parse(auditRaw);
  equal(auditOut.replayed, true, "audit_env.lean failed C++ kernel replay");
  equal(
    auditOut.forgeTestRejected,
    true,
    "audit_env.lean failed forge self-test"
  );

  // 13 targeted semantic adversarial mutations — each MUST fail semantically under Lean 4.21.0
  const srcPath = `${KERNEL_V2_DIR}/Uncertainty.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "drop-conformal-n-plus-1",
      from: "def conformalRank (n alphaNum alphaDen : Nat) : Nat :=\n  ceilDiv ((n + 1) * (alphaDen - alphaNum)) alphaDen",
      to: "def conformalRank (n alphaNum alphaDen : Nat) : Nat :=\n  ceilDiv (n * (alphaDen - alphaNum)) alphaDen",
    },
    {
      name: "floor-instead-of-ceil-div",
      from: "def ceilDiv (a b : Nat) : Nat := (a + b - 1) / b",
      to: "def ceilDiv (a b : Nat) : Nat := a / b",
    },
    {
      name: "flip-insertSorted-order",
      from: "| y :: ys => if x ≤ y then x :: y :: ys else y :: insertSorted x ys",
      to: "| y :: ys => if y ≤ x then x :: y :: ys else y :: insertSorted x ys",
    },
    {
      name: "shift-kthOrderStat-off-by-one",
      from: "def kthOrderStat (k : Nat) (xs : List Int) : Int :=\n  listGetD (isort xs) (k - 1)",
      to: "def kthOrderStat (k : Nat) (xs : List Int) : Int :=\n  listGetD (isort xs) k",
    },
    {
      name: "conformal-overflow-returns-false",
      from: "def conformalCovered (cal : List Int) (alphaNum alphaDen : Nat) (x : Int) : Bool :=\n  match conformalRank cal.length alphaNum alphaDen with\n  | 0 => false\n  | k =>\n    if cal.length < k then true\n    else decide (x ≤ kthOrderStat k cal)",
      to: "def conformalCovered (cal : List Int) (alphaNum alphaDen : Nat) (x : Int) : Bool :=\n  match conformalRank cal.length alphaNum alphaDen with\n  | 0 => false\n  | k =>\n    if cal.length < k then false\n    else decide (x ≤ kthOrderStat k cal)",
    },
    {
      name: "ttBefore-non-strict-le",
      from: "def ttBefore (a b : TTInterval) : Bel :=\n  if a.latest < b.earliest then Bel.T",
      to: "def ttBefore (a b : TTInterval) : Bel :=\n  if a.latest ≤ b.earliest then Bel.T",
    },
    {
      name: "ttBefore-overlap-returns-T",
      from: "def ttBefore (a b : TTInterval) : Bel :=\n  if a.latest < b.earliest then Bel.T\n  else if b.latest < a.earliest then Bel.F\n  else Bel.U",
      to: "def ttBefore (a b : TTInterval) : Bel :=\n  if a.latest < b.earliest then Bel.T\n  else if b.latest < a.earliest then Bel.F\n  else Bel.T",
    },
    {
      name: "ttBefore-swap-F-to-T",
      from: "def ttBefore (a b : TTInterval) : Bel :=\n  if a.latest < b.earliest then Bel.T\n  else if b.latest < a.earliest then Bel.F\n  else Bel.U",
      to: "def ttBefore (a b : TTInterval) : Bel :=\n  if a.latest < b.earliest then Bel.T\n  else if b.latest < a.earliest then Bel.T\n  else Bel.U",
    },
    {
      name: "qPos-add-wrong-numerator",
      from: "def add (a b : QPos) : QPos :=\n  ⟨a.num * b.den + b.num * a.den, a.den * b.den, Nat.mul_pos a.denPos b.denPos⟩",
      to: "def add (a b : QPos) : QPos :=\n  ⟨a.num + b.num, a.den * b.den, Nat.mul_pos a.denPos b.denPos⟩",
    },
    {
      name: "tropical-wrong-zero-identity",
      from: "def tropicalSemiring : KSemiring Tropical where\n  eqv := Eq\n  zero := Tropical.inf",
      to: "def tropicalSemiring : KSemiring Tropical where\n  eqv := Eq\n  zero := Tropical.fin 0",
    },
    {
      name: "kJoin-uses-add-instead-of-mul",
      from: "def kJoin {A B K : Type} (S : KSemiring K) (r1 : KRel A K) (r2 : KRel B K) : KRel (A × B) K :=\n  fun xy => S.mul (r1 xy.1) (r2 xy.2)",
      to: "def kJoin {A B K : Type} (S : KSemiring K) (r1 : KRel A K) (r2 : KRel B K) : KRel (A × B) K :=\n  fun xy => S.add (r1 xy.1) (r2 xy.2)",
    },
    {
      name: "bayes-skip-normalization",
      from: "  if h : 0 < z.num then\n    some (joint.map (fun w => QPos.divPos w z h))\n  else\n    none",
      to: "  if _h : 0 < z.num then\n    some joint\n  else\n    none",
    },
    {
      name: "bayes-zero-evidence-returns-empty-some",
      from: "  if h : 0 < z.num then\n    some (joint.map (fun w => QPos.divPos w z h))\n  else\n    none",
      to: "  if h : 0 < z.num then\n    some (joint.map (fun w => QPos.divPos w z h))\n  else\n    some []",
    },
  ];

  for (const mut of mutations) {
    const parts = src.split(mut.from);
    equal(
      parts.length,
      2,
      `Expected unique mutation target for '${mut.name}', found ${parts.length - 1}`
    );
    const r = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      env: leanEnv,
      input: parts.join(mut.to),
    });
    equal(
      r.status,
      1,
      `Adversarial mutation MUST fail Lean typecheck: ${mut.name}`
    );
    const diag = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    ok(
      !(
        diag.includes("unexpected token") || diag.includes("unknown identifier")
      ),
      `Mutation '${mut.name}' failed due to syntax error rather than semantic proof failure:\n${diag}`
    );
  }

  console.log(
    JSON.stringify({
      forgeTestRejected: true,
      module: basename(srcPath),
      mutationsRejected: mutations.length,
      ok: true,
      theoremsVerified: theorems.length,
      zeroChoice: true,
      zeroWarnings: true,
    })
  );
} finally {
  rmSync(directory, { force: true, recursive: true });
}
