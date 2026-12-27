// W4 (StaticAnalysis) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles StaticAnalysis.lean (plus its transitive kernel-v2 imports) into an isolated
// tmpdir with `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// StaticAnalysis.lean), and verifies 11 targeted semantic mutations are rejected.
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
    timeout: 60_000,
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
    leanFile: "CanonicalData.lean",
    module: "CanonicalData",
    relPath: `${KERNEL_V2_DIR}/CanonicalData.lean`,
  },
  {
    leanFile: "CalmZSet.lean",
    module: "CalmZSet",
    relPath: `${KERNEL_V2_DIR}/CalmZSet.lean`,
  },
  {
    leanFile: "StaticAnalysis.lean",
    module: "StaticAnalysis",
    relPath: `${KERNEL_V2_DIR}/StaticAnalysis.lean`,
  },
];

const theorems = [
  "strEqB_refl",
  "strEqB_eq_true_iff",
  "natBeq_refl",
  "natBeq_eq_true_iff",
  "natBeq_eq_false_iff",
  "intLeB_eq_true_iff",
  "intEqB_eq_true_iff",
  "natLeB_eq_true_iff",
  "capSubset_refl",
  "capSubset_trans",
  "capMem_capAdd_iff",
  "capMem_capUnion_iff",
  "capMem_capInter_iff",
  "capMem_capRemove_iff",
  "capSubB_iff_capSubset",
  "capSubset_capUnion_iff",
  "capSubset_capAdd_right_iff",
  "capSubset_capInter_right_iff",
  "staticCheckCaps_iff_inferEffects",
  "inferEffects_sound",
  "staticCheckCaps_mono",
  "handler_discharge_effects",
  "CompCapSafe_bind",
  "CompCapSafe_handleComp",
  "evalExpr_capSafe",
  "runLinear_capSafe_no_violation",
  "staticCheckCaps_sound",
  "handler_discharge_sound",
  "staticCheckCaps_fiber_blocks_forbidden",
  "CompTokenBudget_to_noDoubleResume",
  "CompTokenBudget_shift",
  "CompNoDoubleResume_bind",
  "CompTokenBudget_bind",
  "CompNoDoubleResume_handleComp",
  "evalExpr_linearSafe",
  "runLinear_noDoubleResume",
  "checkOneShotResume_sound",
  "checkHandlersLinear_sound",
  "checkOneShotResume_at_most_once",
  "if_branches_oneShot_accepted",
  "nested_handler_shadows_resume",
  "predImplies_refl",
  "predImplies_sound",
  "predImplies_trans",
  "hasSchemaKey_of_mem",
  "hasSchemaKey_iff_exists",
  "keysSubset_iff",
  "keysSubset_refl",
  "keysSubset_trans",
  "allKeysInSchema_mono",
  "fieldMatch_iff",
  "fieldsInclude_iff",
  "schemaIncludes_refl",
  "schemaIncludes_trans",
  "schemaIncludes_sound",
  "refine_strengthening_sound",
  "refine_sub_base",
  "refine_range_matches_canonical",
  "inferPol_sound",
  "staticMono_sound",
  "staticMono_implies_calm_monotone",
  "staticMono_implies_confluent",
  "double_neg_is_mono",
  "positive_lfp_is_mono",
  "negative_lfp_is_nonmono",
  "Controls.bad_let_max_allows_double_resume",
  "Controls.unchecked_handler_allows_cap_escalation",
  "Controls.covariant_only_record_misses_required_field",
  "Controls.negation_as_mono_violates_monotonicity",
  "Controls.dropped_refinement_accepts_out_of_range",
  "Controls.open_sub_closed_record_unsound",
  "Controls.agg_count_nonmonotone",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w4-static-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "StaticAnalysis"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "StaticAnalysis") {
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
        leanFiles: ["StaticAnalysis.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["StaticAnalysis.lean"],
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
  const srcPath = `${KERNEL_V2_DIR}/StaticAnalysis.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "drop-handle-hbody-cap-check",
      from: "staticCheckCaps (capAdd allowed op) body && staticCheckCaps allowed hBody",
      to: "staticCheckCaps (capAdd allowed op) body",
    },
    {
      name: "drop-restrict-cap-inter",
      from: "| .restrict caps body => staticCheckCaps (capInter allowed caps) body",
      to: "| .restrict _ body => staticCheckCaps allowed body",
    },
    {
      name: "flip-let-resumeCount-to-max",
      from: "| .letE _ rhs body => resumeCount rhs + resumeCount body",
      to: "| .letE _ rhs body => Nat.max (resumeCount rhs) (resumeCount body)",
    },
    {
      name: "drop-handle-linear-count-check",
      from: "checkHandlersLinear body && checkHandlersLinear hBody && natLeB (resumeCount hBody) 1",
      to: "checkHandlersLinear body && checkHandlersLinear hBody",
    },
    {
      name: "flip-predImplies-intGe-direction",
      from: "| .intGe a, .intGe b => intLeB b a",
      to: "| .intGe a, .intGe b => intLeB a b",
    },
    {
      name: "drop-refine-predImplies-in-schemaIncludes",
      from: "(schemaIncludes b1 b2 && predImplies p1 p2) || schemaIncludes b1 (.sRefine b2 p2)",
      to: "schemaIncludes b1 b2 || schemaIncludes b1 (.sRefine b2 p2)",
    },
    {
      name: "allow-open-sub-closed-record",
      from: "| .openRec, .closedRec => false",
      to: "| .openRec, .closedRec => true",
    },
    {
      name: "drop-closed-record-keysSubset",
      from: "fieldsInclude fs1 fs2 &&\n      (match k2 with | .openRec => true | .closedRec => keysSubset fs1 fs2)",
      to: "fieldsInclude fs1 fs2 &&\n      (match k2 with | .openRec => true | .closedRec => true)",
    },
    {
      name: "break-polNeg-mono-to-mono",
      from: "def polNeg : Polarity → Polarity\n  | .const => .const\n  | .mono => .anti",
      to: "def polNeg : Polarity → Polarity\n  | .const => .const\n  | .mono => .mono",
    },
    {
      name: "break-polAgg-to-mono",
      from: "def polAgg : Polarity → Polarity\n  | .const => .const\n  | _ => .nonmono",
      to: "def polAgg : Polarity → Polarity\n  | .const => .const\n  | _ => .mono",
    },
    {
      name: "break-lfp-ignore-recVar-polarity",
      from: "if isMonoPol xPol then\n        inferPol dbPol (fun y => if Nat.beq y x then .const else varPol y) body\n      else\n        .nonmono",
      to: "inferPol dbPol (fun y => if Nat.beq y x then .const else varPol y) body",
    },
  ];

  for (const mut of mutations) {
    const parts = src.split(mut.from);
    equal(
      parts.length,
      2,
      `Expected unique mutation target for '${mut.name}', found ${parts.length - 1}`
    );
    const r = spawnSync("lean", ["-DmaxHeartbeats=200000", "--stdin"], {
      encoding: "utf8",
      env: leanEnv,
      input: parts.join(mut.to),
      maxBuffer: 32 * 1024 * 1024,
      timeout: 30_000,
    });
    equal(
      r.error,
      undefined,
      `Mutation '${mut.name}' errored/timed out: ${r.error?.message}`
    );
    equal(
      r.signal,
      null,
      `Mutation '${mut.name}' terminated by signal: ${r.signal}`
    );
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
