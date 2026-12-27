// W7 (SchemaEvolution) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles SchemaEvolution.lean (plus its transitive kernel-v2 imports) into a fresh
// tmpdir with `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// SchemaEvolution.lean), and verifies 13 targeted semantic mutations are rejected.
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
    leanFile: "BitemporalStorage.lean",
    module: "BitemporalStorage",
    relPath: `${KERNEL_V2_DIR}/BitemporalStorage.lean`,
  },
  {
    leanFile: "ProllyMerge.lean",
    module: "ProllyMerge",
    relPath: `${KERNEL_V2_DIR}/ProllyMerge.lean`,
  },
  {
    leanFile: "SchemaEvolution.lean",
    module: "SchemaEvolution",
    relPath: `${KERNEL_V2_DIR}/SchemaEvolution.lean`,
  },
];

const theorems = [
  "rawSet_sorted",
  "rawCanon_sorted",
  "rawDel_sorted",
  "rawGet_rawSet_same",
  "rawGet_rawSet_other",
  "rawGet_rawDel_same",
  "rawGet_rawDel_other",
  "raw_sorted_ext",
  "CanonRec.ext",
  "canonRec_ext",
  "canonGet_set_same",
  "canonGet_set_other",
  "canonGet_del_same",
  "canonGet_del_other",
  "bijLens_vwb",
  "idLens_vwb",
  "composeLens_vwb",
  "AbsentField.ext",
  "HasField.ext",
  "DefaultCanonField.ext",
  "renameFieldLens_vwb",
  "swapKey_involutive",
  "canonGet_swapFieldRec",
  "swapFieldLens_vwb",
  "addOptionalWithDefaultLens_vwb",
  "addOptionalWithDefault_createGet",
  "defaultMaterializeLens_vwb",
  "convertValueLens_vwb",
  "DollarRat.ext",
  "centsToDollarsLens_vwb",
  "composedMigrationLens_vwb",
  "swapEditLens_commute",
  "rowUpdateDelta_noop",
  "rowUpdateDelta_apply",
  "editLens_bwd_noop_zero",
  "editLens_bwd_putget",
  "liftLensZSet_add",
  "liftLensZSet_neg",
  "liftLensZSet_cancel",
  "liftLensZSet_roundtrip",
  "liftLensZSet_comp",
  "liftLensZSet_single",
  "liftLensZSet_rowUpdateDelta",
  "liftLensZSet_zTotal_conserved",
  "liftLensZSet_preserves_calm",
  "liftLensZSet_calm_confluent",
  "liftLensZSet_zMerge3_commute",
  "migrateBiLog_queryBi_commute",
  "migrateBiLog_history_immutable",
  "canonRec_prolly_tamper_detected",
  "bijLens_preserves_prolly_distinct",
  "f1_invariant_implies_safety",
  "f1_upsert_preserves",
  "f1_delete_preserves",
  "f1_backfill_preserves",
  "f1_dropIndex_preserves",
  "F1Steps.trans",
  "f1_step_preserves",
  "f1_adjacent_versions_safe",
  "f1InitCluster_invariant",
  "f1_full_upgrade_lifecycle_safe",
  "f1_rollback_safe",
  "f1_rollback_from_public_safe",
  "f1Upsert_zset_exact",
  "Controls.single_step_jump_corrupts",
  "Controls.three_version_lease_violation_corrupts",
  "Controls.lossy_projection_violates_getput",
  "Controls.nonbijective_rename_collision_violates_laws",
  "Controls.untranslated_retraction_leaks",
  "Controls.skip_backfill_corrupts_public_read",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w7-evolution-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "SchemaEvolution"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "SchemaEvolution") {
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
        leanFiles: ["SchemaEvolution.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["SchemaEvolution.lean"],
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

  // Double-check zero Classical.choice on every single verified theorem in audit JSON
  const verifiedThms = auditOut.verified["SchemaEvolution.lean"].theorems;
  for (const t of theorems) {
    ok(verifiedThms[t], `Missing verified entry for theorem '${t}'`);
    ok(
      !verifiedThms[t].axioms.includes("Classical.choice"),
      `Unexpected Classical.choice in theorem '${t}': ${JSON.stringify(verifiedThms[t].axioms)}`
    );
  }

  // 13 targeted semantic adversarial mutations — each MUST fail semantically under Lean 4.21.0
  const srcPath = `${KERNEL_V2_DIR}/SchemaEvolution.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "break-rawSet-reverse-insert-order",
      from: "    match Nat.decLt k k' with\n    | isTrue _ => (k, v) :: (k', v') :: rest",
      to: "    match Nat.decLt k k' with\n    | isTrue _ => (k', v') :: (k, v) :: rest",
    },
    {
      name: "break-rawDel-keep-deleted-entry",
      from: "      match Nat.decEq k k' with\n      | isTrue _ => rest",
      to: "      match Nat.decEq k k' with\n      | isTrue _ => (k', v') :: rest",
    },
    {
      name: "break-composeLens-ignore-view-on-put",
      from: "  put := fun c a => l1.put (l2.put c (l1.get a)) a",
      to: "  put := fun _ a => a",
    },
    {
      name: "break-moveFieldRaw-skip-src-delete",
      from: "  | some v => canonSet (canonDel r src) dst v",
      to: "  | some v => canonSet r dst v",
    },
    {
      name: "break-swapFieldRec-drop-a-value",
      from: "    match va with\n    | some v => canonSet r1 b v",
      to: "    match va with\n    | some _ => canonDel r1 b",
    },
    {
      name: "break-addOptionalWithDefault-lossy-put",
      from: "    match canonGet s k with\n    | some val => canonSet v.record k val",
      to: "    match canonGet s k with\n    | some _ => v.record",
    },
    {
      name: "break-offsetCodec-wrong-decode-sign",
      from: "  decode := fun y => y - delta",
      to: "  decode := fun y => y + delta",
    },
    {
      name: "break-convertValueRec-identity-ignores-codec",
      from: "def convertValueRec (k : FieldId) (f : Int → Int) (r : CanonRec) : CanonRec :=\n  match canonGet r k with\n  | some v => canonSet r k (f v)",
      to: "def convertValueRec (k : FieldId) (_f : Int → Int) (r : CanonRec) : CanonRec :=\n  match canonGet r k with\n  | some v => canonSet r k v",
    },
    {
      name: "break-rowUpdateDelta-add-instead-of-retract",
      from: "  zAdd (zSingle newRow 1) (zSingle oldRow (-1))",
      to: "  zAdd (zSingle newRow 1) (zSingle oldRow 1)",
    },
    {
      name: "break-f1Upsert-deleteOnly-skip-cleanup",
      from: "    | .deleteOnly =>\n      fun v' k => match Nat.decEq k pk with | isTrue _ => false | isFalse _ => st.idx v' k",
      to: "    | .deleteOnly => st.idx",
    },
    {
      name: "break-f1Delete-skip-index-cleanup",
      from: "    | .deleteOnly | .writeOnly | .pub =>\n      fun v' k => match Nat.decEq k pk with | isTrue _ => false | isFalse _ => st.idx v' k",
      to: "    | .deleteOnly | .writeOnly | .pub => st.idx",
    },
    {
      name: "break-f1Backfill-skip-populating-index",
      from: "  idx := fun v pk =>\n    match st.tbl pk with\n    | some v' => decide (v' = v)",
      to: "  idx := fun _ pk =>\n    match st.tbl pk with\n    | some _ => false",
    },
    {
      name: "break-f1Read-pub-returns-false",
      from: "  match st.nodeStage node with\n  | .pub => st.idx v pk",
      to: "  match st.nodeStage node with\n  | .pub => false",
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
