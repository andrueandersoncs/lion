// W9 (CoordinationElision) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles CoordinationElision.lean (plus its transitive kernel-v2 imports) with
// `-DwarningAsError=true` inside an isolated tmpdir(), replays every .olean through
// audit_env.lean (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice
// in CoordinationElision.lean), and verifies 13 targeted semantic mutations are rejected.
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
    leanFile: "ProllyMerge.lean",
    module: "ProllyMerge",
    relPath: `${KERNEL_V2_DIR}/ProllyMerge.lean`,
  },
  {
    leanFile: "CoordinationElision.lean",
    module: "CoordinationElision",
    relPath: `${KERNEL_V2_DIR}/CoordinationElision.lean`,
  },
];

const theorems = [
  "pairLtB_irrefl",
  "pairLtB_trans",
  "pairLtB_trichotomy",
  "listPairLtB_irrefl",
  "listPairLtB_trans",
  "listPairLtB_trichotomy",
  "sdLtB_irrefl",
  "sdLtB_trans",
  "sdLtB_asym",
  "sdLtB_trichotomy",
  "allGt_of_mem",
  "allGt_of_forall",
  "allGt_of_lt",
  "strictlySorted_eq_of_mem_iff",
  "mem_insertSorted",
  "strictlySorted_insertSorted",
  "mem_mergeSorted",
  "strictlySorted_mergeSorted",
  "epochLattice_ext",
  "epochLattice_join_comm",
  "epochLattice_join_assoc",
  "epochLattice_join_idem",
  "mem_deliverAll",
  "watermark_deliverAll",
  "mem_filterEpoch",
  "strictlySorted_filterEpoch",
  "sumEnvelopes_insertSorted_fresh",
  "sumEnvelopes_mergeSorted_disjoint",
  "materializeAll_epochJoin_disjoint",
  "epochJoin_matches_zMerge3_disjoint",
  "coordFree_stratum_confluent",
  "coordFree_stratum_confluent_perm",
  "coordFree_prefix_no_retraction",
  "sealed_stratum_deterministic_at_watermark",
  "sealed_stratum_blocks_before_watermark",
  "keyIn_iff_mem",
  "emptyRampStore_wf",
  "txLookup_some_iff_keyIn_keys",
  "txPrepare_preserves_wf",
  "txCommitKey_preserves_wf",
  "txPrepare_all_deps_prepared",
  "maxDepTs_ge_of_mem",
  "maxDepTs_witness",
  "maxDepTs_le_of_all",
  "rampReadKey_ge_round1",
  "rampReadKey_ge_vLatest",
  "ramp_read_atomic_output",
  "ramp_read_atomic",
  "ramp_fast_path_single_round",
  "recSys_nonVacuous",
  "crash_safety_invariant",
  "durable_monotone_step",
  "durable_monotone_across_crashes",
  "weaklyFair_implies_WF",
  "constructive_ranking_liveness",
  "anvil_wf_permanent_recovery",
  "anvil_wf_eventual_recovery",
  "Controls.premature_nonmono_diverges",
  "Controls.naive_read_fractures_tx",
  "Controls.infinite_crash_blocks_liveness",
  "Controls.raw_zset_not_idempotent",
  "Controls.unfair_scheduler_starves_recovery",
  "Controls.unfair_restart_starves_crashed_recovery",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w9-coordination-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "CoordinationElision"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "CoordinationElision") {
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
        leanFiles: ["CoordinationElision.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["CoordinationElision.lean"],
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
  const srcPath = `${KERNEL_V2_DIR}/CoordinationElision.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "drop-epoch-watermark-max",
      from: "   Nat.max a.watermark b.watermark⟩",
      to: "   a.watermark⟩",
    },
    {
      name: "drop-envelope-dedup-on-equal",
      from: "    else x :: ys",
      to: "    else x :: y :: ys",
    },
    {
      name: "swap-insertSorted-branch-order",
      from: "    if sdLtB x y then x :: y :: ys\n    else if sdLtB y x then y :: insertSorted x ys",
      to: "    if sdLtB y x then x :: y :: ys\n    else if sdLtB x y then y :: insertSorted x ys",
    },
    {
      name: "bypass-stratum-watermark-barrier",
      from: "    if e ≤ lat.watermark then\n      some (s.eval (materializeEpochUpTo lat e))\n    else\n      none",
      to: "    some (s.eval (materializeEpochUpTo lat e))",
    },
    {
      name: "wrong-epoch-cutoff-strict-lt",
      from: "    if sd.epoch ≤ cutoff then sd :: filterEpoch cutoff rest",
      to: "    if sd.epoch < cutoff then sd :: filterEpoch cutoff rest",
    },
    {
      name: "misclassify-negation-as-coordFree",
      from: "  if s.hasNegation || s.hasAggregation || s.hasRetraction then",
      to: "  if s.hasAggregation || s.hasRetraction then",
    },
    {
      name: "drop-txPrepare-sibling-metadata",
      from: "      | some v => some ⟨v, tx.ts, tx.deps⟩",
      to: "      | some v => some ⟨v, tx.ts, []⟩",
    },
    {
      name: "drop-ramp-round2-version-upgrade",
      from: "    match store.versions k vl with\n    | some v2 => v2\n    | none => r1",
      to: "    match store.versions k vl with\n    | some _ => r1\n    | none => r1",
    },
    {
      name: "break-ramp-maxDepTs-ignore-sibling",
      from: "    if keyIn k v.md then max v.ts rest else rest",
      to: "    if keyIn k v.md then rest else rest",
    },
    {
      name: "invert-ramp-round2-guard",
      from: "  if r1.ts < vl then\n    match store.versions k vl with",
      to: "  if vl < r1.ts then\n    match store.versions k vl with",
    },
    {
      name: "break-ramp-fast-path-le-guard",
      from: "  decide ((store.latest k).ts < vLatest store readSet k)",
      to: "  decide ((store.latest k).ts ≤ vLatest store readSet k)",
    },
    {
      name: "drop-reconcile-durable-safety-bound",
      from: "    s.durable < t.durable ∧\n    t.durable ≤ s.desired",
      to: "    s.durable < t.durable ∧\n    True",
    },
    {
      name: "wipe-wal-durable-on-crash",
      from: "  fun s t => s.crashed = false ∧ t = { s with crashed := true }",
      to: "  fun s t => s.crashed = false ∧ t = { s with durable := 0, crashed := true }",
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
