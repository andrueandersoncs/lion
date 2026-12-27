// W2 (QueryAndSolverOpt) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles QueryAndSolverOpt.lean (plus its transitive kernel-v2 imports) with
// `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// QueryAndSolverOpt.lean), and verifies 11 targeted adversarial mutations are semantically rejected.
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
    leanFile: "Fiber.lean",
    module: "Fiber",
    relPath: `${KERNEL_V2_DIR}/Fiber.lean`,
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
    leanFile: "Evidence.lean",
    module: "Evidence",
    relPath: `${KERNEL_V2_DIR}/Evidence.lean`,
  },
  {
    leanFile: "Temporal.lean",
    module: "Temporal",
    relPath: `${KERNEL_V2_DIR}/Temporal.lean`,
  },
  {
    leanFile: "Fairness.lean",
    module: "Fairness",
    relPath: `${KERNEL_V2_DIR}/Fairness.lean`,
  },
  {
    leanFile: "Refinement.lean",
    module: "Refinement",
    relPath: `${KERNEL_V2_DIR}/Refinement.lean`,
  },
  {
    leanFile: "CanonicalData.lean",
    module: "CanonicalData",
    relPath: `${KERNEL_V2_DIR}/CanonicalData.lean`,
  },
  {
    leanFile: "ChaseEUF.lean",
    module: "ChaseEUF",
    relPath: `${KERNEL_V2_DIR}/ChaseEUF.lean`,
  },
  {
    leanFile: "DeBruijnKernel.lean",
    module: "DeBruijnKernel",
    relPath: `${KERNEL_V2_DIR}/DeBruijnKernel.lean`,
  },
  {
    leanFile: "CheckerSoundnessV2.lean",
    module: "CheckerSoundnessV2",
    relPath: `${KERNEL_V2_DIR}/CheckerSoundnessV2.lean`,
  },
  {
    leanFile: "QueryAndSolverOpt.lean",
    module: "QueryAndSolverOpt",
    relPath: `${KERNEL_V2_DIR}/QueryAndSolverOpt.lean`,
  },
];

const theorems = [
  "qInv_mul_cancel",
  "mul_qInv_cancel",
  "qInv_pos",
  "infLe_refl",
  "infLt_irrefl",
  "infLe_trans",
  "infLt_of_le_of_lt",
  "gapDelta_pos",
  "chooseDelta_pos",
  "infEval_lt_of_gap",
  "infEval_le_of_gap",
  "infEval_evalInfLin",
  "infRat_sat_implies_real_sat",
  "pivotScale_iff",
  "rowElim_iff",
  "rowElim_zeroes_pivot",
  "allNonneg_extractFarkasWeights",
  "dualSimplex_conflict_extract_sound",
  "twoWatched_not_conflicting",
  "twoWatched_skip_semantic_sound",
  "twoWatched_backtrack_monotone",
  "twoWatched_conflict_sound",
  "twoWatched_unit_sound",
  "resolution_sound",
  "resolveClause_mem_iff",
  "rup_learned_preserves_models",
  "cdcl_learned_chain_preserves_models",
  "join_order_invariant",
  "scatterSlots_canonical",
  "intersectTwo_mem_iff",
  "intersectAll_mem_iff",
  "intersectAll_length_le_min",
  "dedupNat_nodup",
  "trieSlice_mem_iff",
  "freeJoinCandidates_length_le_min",
  "freeJoin_sound",
  "freeJoin_complete",
  "cong_cons_mono",
  "egraphEmpty_sound",
  "egraphPushEq_sound",
  "egraphLink_sound",
  "egraphUndoOne_applyOp",
  "egraphRollbackTo_restores_all",
  "Controls.wrong_sign_farkas_rejected",
  "Controls.strict_infinitesimal_ignored_unsound",
  "Controls.single_watch_misses_unit",
  "Controls.duplicate_watch_misses_unit",
  "Controls.wrong_uip_sign_unsound",
  "Controls.freeJoin_drop_atom_unsound",
  "Controls.stale_rollback_leaks_eq",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w2-solver-opt-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "QueryAndSolverOpt"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "QueryAndSolverOpt") {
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
        leanFiles: ["QueryAndSolverOpt.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["QueryAndSolverOpt.lean"],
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

  // 11 targeted semantic adversarial mutations — each MUST fail semantically under Lean 4.21.0
  const srcPath = `${KERNEL_V2_DIR}/QueryAndSolverOpt.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "drop-strict-infinitesimal-offset",
      from: "def infStrictUpper (r : QRat) : InfRat := ⟨r, QRat.ofInt (-1)⟩",
      to: "def infStrictUpper (r : QRat) : InfRat := ⟨r, QRatExt.zero⟩",
    },
    {
      name: "flip-rowElim-subtraction-sign",
      from: "def rowElim (factor : QRat) (r1 r2 : List QRat) : List QRat :=\n  rVecAdd r2 (rVecScale (QRat.neg factor) r1)",
      to: "def rowElim (factor : QRat) (r1 r2 : List QRat) : List QRat :=\n  rVecAdd r2 (rVecScale factor r1)",
    },
    {
      name: "drop-extractFarkasWeights-sign-flip",
      from: "def extractFarkasWeights (flip : Bool) (row : List QRat) : List QRat :=\n  if flip then row.map QRat.neg else row",
      to: "def extractFarkasWeights (_flip : Bool) (row : List QRat) : List QRat :=\n  row",
    },
    {
      name: "flip-litFalse-polarity",
      from: "def litFalse (A : List Lit) (l : Lit) : Bool := litIn (negLit l) A",
      to: "def litFalse (A : List Lit) (l : Lit) : Bool := litIn l A",
    },
    {
      name: "break-resolution-swap-pivot-polarity",
      from: "c1.filter (fun l => l != p) ++ c2.filter (fun l => l != negLit p)",
      to: "c1.filter (fun l => l != negLit p) ++ c2.filter (fun l => l != p)",
    },
    {
      name: "break-resolution-drop-same-polarity",
      from: "c1.filter (fun l => l != p) ++ c2.filter (fun l => l != negLit p)",
      to: "c1.filter (fun l => l != p) ++ c2.filter (fun l => l != p)",
    },
    {
      name: "break-scatterSlots-lookup-none",
      from: "if idx == target then some v else lookupSlot idxs vs target",
      to: "if idx == target then none else lookupSlot idxs vs target",
    },
    {
      name: "break-intersectAll-to-union",
      from: "xs.filter (fun x => ys.contains x)",
      to: "xs ++ ys",
    },
    {
      name: "break-freeJoin-drop-leaf-check",
      from: "if atoms.all (fun a => (db a.rel).any (matchArgs env a.args)) then [env] else []",
      to: "[env]",
    },
    {
      name: "break-partialMatchArgs-reject-unbound",
      from: "| none => partialMatchArgs env as ts",
      to: "| none => false",
    },
    {
      name: "break-egraphUndoOne-skip-parent-restore",
      from: "| .setParent k old :: rest => ⟨st.eqs, updateParent st.parent k old, rest⟩",
      to: "| .setParent _ _ :: rest => ⟨st.eqs, st.parent, rest⟩",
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
