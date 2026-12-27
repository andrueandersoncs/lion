// W5 (SymbolicSynth) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles SymbolicSynth.lean (plus its transitive kernel-v2 imports) in an isolated
// tmpdir() with `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// SymbolicSynth.lean), and verifies 13 targeted semantic adversarial mutations fail.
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
    leanFile: "EffectWP.lean",
    module: "EffectWP",
    relPath: `${KERNEL_V2_DIR}/EffectWP.lean`,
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
    leanFile: "SymbolicSynth.lean",
    module: "SymbolicSynth",
    relPath: `${KERNEL_V2_DIR}/SymbolicSynth.lean`,
  },
];

const theorems = [
  "compileSynth_exec_eq",
  "wpSynth_mono",
  "wpSynth_iff_wpComp",
  "wpSynth_sound",
  "wpSynth_complete",
  "wpSynth_fill_hole",
  "wpSymbolicVerifier_sound",
  "cegis_sound",
  "cegis_cex_eliminates_equiv_class",
  "cegis_cex_eliminates_bad_candidate",
  "cegis_cex_eliminates_self",
  "cegisFinite_sound",
  "cegisFinite_never_eliminates_valid",
  "cegis_terminates_finite_space",
  "cegisFinite_no_revisit",
  "absCheck_iff",
  "absProg_wp_valid",
  "abs_cegis_concrete_synthesis",
  "pathFromInit_reachable",
  "reachable_iff_pathFromInit",
  "run_implies_reachable",
  "loopInv_vc_inv",
  "loopInv_vc_sound",
  "loopInv_vc_implies_always",
  "whileLoop_wp_vc_sound",
  "kInd_vc_sound",
  "kInd_vc_implies_always",
  "loopInv_vc_to_kInd1",
  "finKInd_implies_reachable_safe",
  "relWP_mono",
  "relWP_sound",
  "relWP_complete",
  "relWP_iff_wpSynth_nest",
  "relWP_seq_rule",
  "relWP_sat2Safety",
  "relWP_nonInterference",
  "relWP_determinism",
  "relWP_equiv_on_pre",
  "relWP_implies_ptEquiv",
  "relWP_refinement_preserves_safety",
  "parity_prog_nonInterfering",
  "clover_wp_establishes_codeSpec",
  "clover_triangle_coherent",
  "clover_drift_codeSpec",
  "clover_drift_codeDoc",
  "clover_drift_docSpec",
  "clover_drift_detection_complete",
  "clover_decidable_drift_complete",
  "clover_code_equiv_preserves_triangle",
  "clover_synthesis_closes_triangle",
  "Controls.checkGridFrom_iff",
  "Controls.checkFiniteGrid_sound",
  "Controls.finiteGrid_misses_unbounded_bug",
  "Controls.oneInd_fails_twoInd_succeeds",
  "Controls.missing_base_case_kInd_unsound",
  "Controls.oneSafety_misses_twoSafety_leak",
  "Controls.twoEdge_clover_blind_spot",
  "Controls.stale_cex_breaks_cegis_termination",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w5-synth-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "SymbolicSynth"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "SymbolicSynth") {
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
        leanFiles: ["SymbolicSynth.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["SymbolicSynth.lean"],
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
  const srcPath = `${KERNEL_V2_DIR}/SymbolicSynth.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "compileSynth-addConst-skip-update",
      from: "| .addConst k => Comp.bind getCell (fun x => putCell (x + k))",
      to: "| .addConst _ => Comp.bind getCell (fun x => putCell x)",
    },
    {
      name: "wpSynth-drop-else-branch",
      from: "  | .ite c t e, post, x =>\n      (evalCond c x = true → wpSynth t post x) ∧\n      (evalCond c x = false → wpSynth e post x)",
      to: "  | .ite c t _, post, x =>\n      (evalCond c x = true → wpSynth t post x) ∧\n      (evalCond c x = false → True)",
    },
    {
      name: "wpSynth-swap-seq-order",
      from: "| .seq p1 p2, post, x => wpSynth p1 (wpSynth p2 post) x",
      to: "| .seq p1 p2, post, x => wpSynth p2 (wpSynth p1 post) x",
    },
    {
      name: "wpSynth-neg-wrong-sign",
      from: "| .neg, post, x => post (-x)",
      to: "| .neg, post, x => post x",
    },
    {
      name: "cegisRun-accept-on-cex",
      from: "| .counterexample x => cegisRun synth verify fuel (x :: cex)",
      to: "| .counterexample _ => .synthesized p cex",
    },
    {
      name: "cegisFinite-forget-cex",
      from: "        | .counterexample x =>\n          cegisFiniteRun postCheck verify fuel' (x :: cex)\n            (cands.filter (consistentB postCheck (x :: cex)))",
      to: "        | .counterexample _ =>\n          cegisFiniteRun postCheck verify fuel' cex\n            (cands.filter (consistentB postCheck cex))",
    },
    {
      name: "cegisFinite-accept-unverified",
      from: "        | .counterexample x =>\n          cegisFiniteRun postCheck verify fuel' (x :: cex)\n            (cands.filter (consistentB postCheck (x :: cex)))",
      to: "        | .counterexample x => .synthesized p (x :: cex)",
    },
    {
      name: "kInd-drop-base-last-step",
      from: "base : ∀ i s, i < k → Reachable sys i s → PropP s",
      to: "base : ∀ i s, i + 1 < k → Reachable sys i s → PropP s",
    },
    {
      name: "relWP-drop-cross-branch-tf",
      from: "(evalCond c1 x1 = true → evalCond c2 x2 = false → relWP t1 e2 rpost x1 x2) ∧",
      to: "(evalCond c1 x1 = true → evalCond c2 x2 = false → True) ∧",
    },
    {
      name: "relWP-swap-seq-operands",
      from: "  | .seq a1 b1, .seq a2 b2, rpost, x1, x2 =>\n      relWP a1 a2 (relWP b1 b2 rpost) x1 x2",
      to: "  | .seq a1 b1, .seq a2 b2, rpost, x1, x2 =>\n      relWP b1 b2 (relWP a1 a2 rpost) x1 x2",
    },
    {
      name: "clover-tautologize-docSpec-post",
      from: "(∀ x y, spec.pre x → (doc.docPost x y ↔ spec.post x y))",
      to: "(∀ x y, spec.pre x → (doc.docPost x y ↔ doc.docPost x y))",
    },
    {
      name: "clover-point-drop-docSpec-eq",
      from: "specCheck x out && docCheck x out && (specCheck x y == docCheck x y)",
      to: "specCheck x out && docCheck x out",
    },
    {
      name: "finiteGrid-skip-upper-endpoint",
      from: "checkGridFrom lo ((hi - lo).toNat + 1) postB p",
      to: "checkGridFrom lo ((hi - lo).toNat) postB p",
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
