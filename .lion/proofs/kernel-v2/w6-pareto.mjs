// W6 (ParetoPlan) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles ParetoPlan.lean (plus its transitive kernel-v2 imports) with
// `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// ParetoPlan.lean), and verifies 13 targeted semantic adversarial mutations are rejected.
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
    leanFile: "ParetoPlan.lean",
    module: "ParetoPlan",
    relPath: `${KERNEL_V2_DIR}/ParetoPlan.lean`,
  },
];

const theorems = [
  "anyB_eq_true_iff",
  "anyB_eq_false_iff",
  "allB_eq_true_iff",
  "mem_filterB_iff",
  "qRat_lt_or_eq_of_le",
  "qRat_lt_or_ge",
  "qRat_lt_trans",
  "qRat_lt_asymm",
  "qRat_not_lt_of_le",
  "qRat_not_lt_of_equiv",
  "qMin_le_left",
  "qMin_le_right",
  "vecEquivB_iff",
  "domLeB_iff",
  "existsLtB_iff",
  "domStrictB_iff",
  "vecEquiv_refl",
  "vecEquiv_symm",
  "vecEquiv_trans",
  "vecEquiv_length",
  "domLe_length",
  "domLe_of_vecEquiv",
  "domLe_refl",
  "domLe_trans",
  "domLe_antisymm",
  "domLe_iff_vecAt",
  "existsLt_iff_vecAt",
  "domStrict_iff_vecAt",
  "domStrict_irrefl",
  "domLe_domStrict_trans",
  "domStrict_domLe_trans",
  "domStrict_trans",
  "domStrict_asymm",
  "vecEquiv_domLe_iff",
  "vecEquiv_domStrict_iff",
  "domLe_iff_domStrict_or_vecEquiv",
  "domStrict_not_vecEquiv",
  "pruneInsert_preserves_inv",
  "paretoFrontier_inv",
  "paretoFrontier_sound",
  "paretoFrontier_complete",
  "paretoFrontier_antichain",
  "paretoFrontier_unique_costs",
  "paretoFrontier_nonempty",
  "paretoBranchBound_prune_sound",
  "canPruneNode_sound",
  "bbSearch_inv",
  "bbSearchList_inv",
  "bbSearch_sound_complete",
  "withinBudgetB_iff",
  "mem_filterBudget_iff",
  "withinBudget_downward_closed",
  "withinBudget_preserves_pareto_optimal",
  "withinBudget_pareto_iff",
  "filterBudget_paretoFrontier_sound_complete",
  "lexLtB_iff",
  "lexLeB_iff",
  "lexLt_irrefl",
  "lexLt_trans",
  "lexLt_asymm",
  "vecEquiv_lexLt_iff",
  "lexLe_refl",
  "lexLe_trans",
  "lexLe_total",
  "lexLt_of_domStrict",
  "lexLe_of_domLe",
  "lexMin_is_pareto_optimal",
  "lexSelect_mem",
  "lexSelect_is_pareto_optimal",
  "budgetLexSelect_sound_optimal",
  "evalRatLin_vecToAssign",
  "checkRatIneq_iff",
  "checkRatSys_iff",
  "omt_cert_sound",
  "omt_cert_sound_vec",
  "evalRatLin_scalarizeObjs",
  "ratDot_le_of_nonneg",
  "posWeights_ratDot_lt_of_domStrict",
  "posWeight_scalar_min_is_pareto_optimal",
  "posWeight_omt_is_pareto_optimal",
  "pareto_omt_cert_sound",
  "verified_lp_omt_example",
  "verified_lp_pareto_cone_example",
  "Controls.nonconvex_pareto_invisible_to_linear_scalarization",
  "Controls.inadmissible_bound_prunes_true_optimum",
  "Controls.weak_dominance_pruning_drops_all_tied_optima",
  "Controls.zero_weight_scalarization_returns_dominated_plan",
  "Controls.zero_weight_omt_certifies_dominated_solution",
  "Controls.negative_dual_weight_rejected_cannot_certify_suboptimal",
  "Controls.single_coord_bb_pruning_drops_tradeoff",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w6-pareto-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "ParetoPlan"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "ParetoPlan") {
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
        leanFiles: ["ParetoPlan.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["ParetoPlan.lean"],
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
  const srcPath = `${KERNEL_V2_DIR}/ParetoPlan.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "domLeB-drop-head-check",
      from: "| a :: as, b :: bs => QRat.leB a b && domLeB as bs",
      to: "| a :: as, b :: bs => domLeB as bs",
    },
    {
      name: "existsLtB-and-instead-of-or",
      from: "| a :: as, b :: bs => QRatExt.ltB a b || existsLtB as bs",
      to: "| a :: as, b :: bs => QRatExt.ltB a b && existsLtB as bs",
    },
    {
      name: "domStrictB-drop-domLeB",
      from: "def domStrictB (u v : CostVec) : Bool :=\n  domLeB u v && existsLtB u v",
      to: "def domStrictB (u v : CostVec) : Bool :=\n  existsLtB u v",
    },
    {
      name: "pruneInsert-skip-dominance-guard",
      from: "if anyB (fun q => domLeB q.2 cand.2) frontier then",
      to: "if false then",
    },
    {
      name: "pruneInsert-keep-dominated-frontier",
      from: "cand :: filterB (fun q => !domStrictB cand.2 q.2) frontier",
      to: "cand :: frontier",
    },
    {
      name: "pruneInsert-strict-instead-of-weak-dedup",
      from: "if anyB (fun q => domLeB q.2 cand.2) frontier then",
      to: "if anyB (fun q => domStrictB q.2 cand.2) frontier then",
    },
    {
      name: "canPruneNode-single-coord-prune",
      from: "def canPruneNode {α : Type} (frontier : List (α × CostVec)) (lb : CostVec) : Bool :=\n  anyB (fun q => domStrictB q.2 lb) frontier",
      to: "def canPruneNode {α : Type} (frontier : List (α × CostVec)) (lb : CostVec) : Bool :=\n  anyB (fun q => existsLtB q.2 lb) frontier",
    },
    {
      name: "withinBudgetB-reverse-direction",
      from: "def withinBudgetB (caps v : CostVec) : Bool :=\n  domLeB v caps",
      to: "def withinBudgetB (caps v : CostVec) : Bool :=\n  domLeB caps v",
    },
    {
      name: "lexLtB-drop-tie-equality-guard",
      from: "| a :: as, b :: bs => QRatExt.ltB a b || (QRat.eqB a b && lexLtB as bs)",
      to: "| a :: as, b :: bs => QRatExt.ltB a b || lexLtB as bs",
    },
    {
      name: "checkOmtCert-drop-farkas-dual-check",
      from: "checkFarkasRat ({ coeffs := obj, rhs := cert.optVal, strict := true } :: sys) cert.dualWeights",
      to: "true",
    },
    {
      name: "checkOmtCert-nonstrict-obj-cut",
      from: "checkFarkasRat ({ coeffs := obj, rhs := cert.optVal, strict := true } :: sys) cert.dualWeights",
      to: "checkFarkasRat ({ coeffs := obj, rhs := cert.optVal, strict := false } :: sys) cert.dualWeights",
    },
    {
      name: "allPosRatB-allow-zero-weight",
      from: "| w :: ws => QRatExt.ltB QRatExt.zero w && allPosRatB ws",
      to: "| w :: ws => QRat.leB QRatExt.zero w && allPosRatB ws",
    },
    {
      name: "checkParetoOmtCert-skip-cone-check",
      from: "checkParetoConeAux objs refCost sys 0 dualCerts",
      to: "true",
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
