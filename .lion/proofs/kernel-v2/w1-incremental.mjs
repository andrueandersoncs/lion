// W1 (IncrementalWfs) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles CalmZSet.lean + IncrementalWfs.lean with zero warnings, replays every .olean
// through audit_env.lean (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms,
// 0 Classical.choice), and verifies 8 targeted adversarial mutations are semantically rejected.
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
    leanFile: "CalmZSet.lean",
    module: "CalmZSet",
    relPath: `${KERNEL_V2_DIR}/CalmZSet.lean`,
  },
  {
    leanFile: "IncrementalWfs.lean",
    module: "IncrementalWfs",
    relPath: `${KERNEL_V2_DIR}/IncrementalWfs.lean`,
  },
];

const theorems = [
  "zDiff_integrate_cancel",
  "zIntegrate_diff_cancel",
  "zDelay_linear",
  "zIntegrate_linear",
  "zDiff_linear",
  "zInc_sound",
  "zInc_comp",
  "zLinear_inc_eq_self",
  "zFilter_inc_eq_self",
  "zJoinDeltaStream_exact",
  "zDistinctDelta_exact",
  "zDistinctDelta_zero_outside_support",
  "zDistinct_inc_stream",
  "posIter_fixed_at_len",
  "lfp_unique_of_sandwich",
  "incInsert_eq_full_lfp",
  "incInsert_eq_full_lfp_canonical",
  "overDelMin_closed",
  "overDelMin_least",
  "dred_surv_in_new_iter",
  "dred_eq_full_lfp",
  "dred_eq_full_lfp_canonical",
  "proofValid_preserved",
  "proofValid_sound_iter",
  "posIter_complete_proof",
  "proofGuided_dred_eq_full_lfp",
  "cone_disjoint_invariance",
  "wfs_cone_disjoint_invariance",
  "Controls.dropped_bilinear_cross_term_unsound",
  "Controls.skip_overdel_retains_phantom",
  "Controls.skip_rederive_drops_alt_proof",
  "Controls.non_disjoint_cone_stale",
  "Controls.cyclic_self_support_retains_phantom",
  "Controls.negation_breaks_positive_inc_and_cone",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w1-incremental-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const out = run(
      "lean",
      [
        "-DwarningAsError=true",
        "-o",
        join(directory, `${m.module}.olean`),
        m.relPath,
      ],
      leanEnv
    );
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
  }

  const manifestPath = join(directory, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      checks: theorems.map((theorem) => ({
        leanFiles: ["IncrementalWfs.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["CalmZSet.lean", "IncrementalWfs.lean"],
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

  const srcPath = `${KERNEL_V2_DIR}/IncrementalWfs.lean`;
  const src = readFileSync(srcPath, "utf8");
  const rejectMutation = (original, replacement, label) => {
    const parts = src.split(original);
    equal(
      parts.length,
      2,
      `Expected unique mutation target match for '${label}', found ${parts.length - 1}`
    );
    const mutant = parts.join(replacement);
    const r = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      env: leanEnv,
      input: mutant,
    });
    equal(
      r.status,
      1,
      `Expected Lean to reject mutation '${label}', got status ${r.status}`
    );
    const diag = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    for (const bad of ["unexpected token", "unknown identifier"]) {
      ok(
        !diag.includes(bad),
        `Mutation '${label}' triggered '${bad}' instead of a semantic/proof failure:\n${diag}`
      );
    }
    return { label, rejected: true };
  };

  const mutations = [
    rejectMutation(
      "def zDelay {K : Type} (s : ZStream K) : ZStream K\n  | 0 => zZero\n  | n + 1 => s n",
      "def zDelay {K : Type} (s : ZStream K) : ZStream K\n  | 0 => zZero\n  | _ + 1 => zZero",
      "broken_dbsp_delay"
    ),
    rejectMutation(
      "    zAdd (zJoin (da t) (zIntegrate db t))\n         (zJoin (zDelay (zIntegrate da) t) (db t))",
      "    zAdd (zJoin (da t) (zIntegrate db t))\n         (zJoin (zZero : ZSet A) (db t))",
      "dropped_join_delay_cross_term"
    ),
    rejectMutation(
      "    else if 0 < prev k ∧ prev k + delta k ≤ 0 then -1\n    else 0",
      "    else 0",
      "broken_distinct_delta_drop_retract"
    ),
    rejectMutation(
      "  rule_propagates : ∀ r, r ∈ rules → (∃ p, p ∈ r.body ∧ overDel p = true) → overDel r.head = true",
      "  rule_propagates : ∀ r, r ∈ rules → (∃ p, p ∈ r.body ∧ overDel p = true) → True",
      "weakened_overdel_drops_rule_prop"
    ),
    rejectMutation(
      "def proofUsesBase (pred : Nat → Bool) : PosProof → Prop\n  | .base a => pred a = true",
      "def proofUsesBase (pred : Nat → Bool) : PosProof → Prop\n  | .base _ => False",
      "broken_proof_uses_base_ignores_retract"
    ),
    rejectMutation(
      "def ConeClosed (rules : List PosRule) (atomRel : Nat → Nat) (cone : Nat → Bool) : Prop :=\n  ∀ r, r ∈ rules → cone (atomRel r.head) = true → ∀ p, p ∈ r.body → cone (atomRel p) = true",
      "def ConeClosed (rules : List PosRule) (atomRel : Nat → Nat) (cone : Nat → Bool) : Prop :=\n  ∀ r, r ∈ rules → cone (atomRel r.head) = true → ∀ p, p ∈ r.body → True",
      "broken_cone_closed_drops_body"
    ),
    rejectMutation(
      "    (∀ p, p ∈ r.posBody → cone (atomRel p) = true) ∧\n    (∀ n, n ∈ r.negBody → cone (atomRel n) = true)",
      "    (∀ p, p ∈ r.posBody → cone (atomRel p) = true) ∧\n    (∀ n, n ∈ r.negBody → True)",
      "broken_wfs_cone_drops_neg_body"
    ),
    rejectMutation(
      "def overDelMin (rules : List PosRule) (baseOld baseNew : Nat → Bool) : Nat → Bool :=\n  overDelIter rules (setDiff baseOld baseNew) (depRulesOf rules).length",
      "def overDelMin (_rules : List PosRule) (_baseOld _baseNew : Nat → Bool) : Nat → Bool :=\n  fun _ => true",
      "full_wipe_overdel_violates_minimality"
    ),
  ];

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
