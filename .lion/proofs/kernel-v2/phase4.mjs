// KERNEL.P4 replay and verification harness.
// Compiles all 23 Lean 4.21.0 modules (Phases 1-4 + 4 newly bridged islands
// Seed, Commit, Teach, Conflict + transitive Strategy & Signed), checks zero
// sorryAx, verifies 6 adversarial Phase 4 mutations fail, runs the executable
// Lion witness proof, and verifies phase4-transcript.jsonl and factory/project.json.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  createKernel,
  isDataVal,
  valToJson,
} from "../../../packages/core/src/index.ts";
import { openProjectDatabase } from "../../../packages/factory/src/index.ts";
import { evalLion } from "../../../packages/factory/src/lion-runtime.ts";

const base = ".lion/proofs/kernel-v2";
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const read = (p) => readFileSync(p, "utf8");
const run = (cmd, args, extraEnv = env) =>
  execFileSync(cmd, args, { encoding: "utf8", env: extraEnv });

ok(run("lean", ["--version"]).includes("version 4.21.0,"));

const leanSources = [
  ".lion/proofs/unified/Core.lean",
  ".lion/proofs/unified/Outcomes.lean",
  ".lion/proofs/signed/Signed.lean",
  ".lion/proofs/strategy/Strategy.lean",
  ".lion/proofs/seed/Seed.lean",
  ".lion/proofs/commit/Commit.lean",
  ".lion/proofs/disclosure/Teach.lean",
  ".lion/proofs/conflict/Conflict.lean",
  `${base}/Fiber.lean`,
  `${base}/Effect.lean`,
  `${base}/Bilattice.lean`,
  `${base}/Evidence.lean`,
  `${base}/Temporal.lean`,
  `${base}/Fairness.lean`,
  `${base}/Refinement.lean`,
  `${base}/CanonicalData.lean`,
  `${base}/ChaseEUF.lean`,
  `${base}/CalmZSet.lean`,
  `${base}/DeBruijnKernel.lean`,
  `${base}/BitemporalStorage.lean`,
  `${base}/ProllyMerge.lean`,
  `${base}/ReferenceCore.lean`,
  `${base}/BridgeStorage.lean`,
];

const phase4Names = new Set([
  "BitemporalStorage",
  "ProllyMerge",
  "ReferenceCore",
  "BridgeStorage",
]);
const directory = mkdtempSync(join(tmpdir(), "lion-kernel-p4-"));
const leanEnv = { ...env, LEAN_PATH: directory };
const checked = {};
try {
  for (const file of leanSources) {
    const name = basename(file, ".lean");
    const out = run(
      "lean",
      ["-o", join(directory, `${name}.olean`), file],
      leanEnv
    ).trim();
    const lines = out ? out.split("\n") : [];
    for (const line of lines) {
      ok(!line.includes("sorryAx"), `Unexpected sorryAx in ${file}: ${line}`);
      ok(
        !line.includes("Lean.ofReduceBool"),
        `Unexpected ofReduceBool in ${file}: ${line}`
      );
      ok(
        !line.includes("Lean.trustCompiler"),
        `Unexpected trustCompiler in ${file}: ${line}`
      );
    }
    if (phase4Names.has(name)) {
      checked[name] = lines;
    }
  }

  function rejectMutation(file, original, replacement, label) {
    const src = read(file);
    const mutant = src.replace(original, replacement);
    ok(src !== mutant, `Mutation target not found in ${file} (${label})`);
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
      `Mutation ${label} caused syntax error instead of proof failure`
    );
    return { label, file, rejected: true };
  }

  // Six targeted adversarial mutations (one per Phase 4 pillar).
  const mutations = [
    rejectMutation(
      `${base}/BitemporalStorage.lean`,
      "  log := st.log.filter (fun e => decide (e.key ≠ target))",
      "  log := st.log",
      "broken_excision_filter"
    ),
    rejectMutation(
      `${base}/BitemporalStorage.lean`,
      "  if expectedRev = st.rev then",
      "  if true then",
      "broken_occ_stale_guard"
    ),
    rejectMutation(
      `${base}/ProllyMerge.lean`,
      "def prollyRoot {H : Type} (alg : HashAlg H) (fs : List (String × Val)) : H :=\n  hashEntries alg (canonFields (canonFieldList fs))",
      "def prollyRoot {H : Type} (alg : HashAlg H) (fs : List (String × Val)) : H :=\n  hashEntries alg (canonFields fs)",
      "broken_prolly_canonicalization"
    ),
    rejectMutation(
      `${base}/ProllyMerge.lean`,
      "  else .conflict left right",
      "  else .ok left",
      "silenced_merge3_conflict"
    ),
    rejectMutation(
      `${base}/ReferenceCore.lean`,
      "  | fuel + 1, w, env, .cCatch body handler =>\n    match evalCore fuel w env body with\n    | .ok v => .ok v\n    | .err _ => evalCore fuel w env handler\n    | .wait => .wait",
      "  | fuel + 1, w, env, .cCatch body handler =>\n    match evalCore fuel w env body with\n    | .ok v => .ok v\n    | .err _ => evalCore fuel w env handler\n    | .wait => evalCore fuel w env handler",
      "swallowed_wait_in_reference_core"
    ),
    rejectMutation(
      `${base}/ReferenceCore.lean`,
      "  probes.find? (fun p => decide (obs p h1 ≠ obs p h2))",
      "  probes.find? (fun p => decide (obs p h1 = obs p h2))",
      "broken_active_disambig_predicate"
    ),
  ];

  // Executable Lion witness proof (assuming overlay isolation, storage checks,
  // OCC stale-rev LRA refutation, and active disambiguation probe selection).
  const witnessPath = `${base}/phase4-evidence.lion.json`;
  const runWitness = (expr) => {
    const out = createKernel().eval(expr);
    equal(
      out.tag,
      "ok",
      out.tag === "err" ? out.error : `Witness halted (${out.tag})`
    );
    ok(isDataVal(out.value), "Witness must return canonical data value");
    return valToJson(out.value);
  };
  const answer = runWitness(JSON.parse(read(witnessPath)));
  equal(answer, {
    verified: true,
    vacuous: false,
    wrongClaim: false,
    distinguishingProbes: [{ p: "p1" }],
    violations: [],
  });

  const results = {
    leanZeroSorry:
      Object.keys(checked).length === 4 &&
      Object.values(checked).every(
        (ls) => ls.length > 0 && ls.every((l) => !l.includes("sorryAx"))
      ),
    bitemporalCommutes:
      checked.BitemporalStorage.some((l) =>
        l.includes("bitemporal_slice_commute")
      ) &&
      checked.BitemporalStorage.some((l) =>
        l.includes("bitemporal_query_commute")
      ) &&
      checked.BitemporalStorage.some((l) =>
        l.includes("bitemporal_history_immutable")
      ),
    excisionAuditPreserved:
      checked.BitemporalStorage.some((l) =>
        l.includes("excise_erases_all_views")
      ) &&
      checked.BitemporalStorage.some((l) =>
        l.includes("excise_preserves_other_keys")
      ) &&
      checked.BitemporalStorage.some((l) =>
        l.includes("excise_preserves_audit")
      ) &&
      checked.BitemporalStorage.some((l) =>
        l.includes("Controls.retraction_leaks_past_tx_vs_excision")
      ),
    prollyAndMerge3Sound:
      checked.ProllyMerge.some((l) =>
        l.includes("prolly_history_independent_swap")
      ) &&
      checked.ProllyMerge.some((l) =>
        l.includes("prolly_nested_rat_canonical")
      ) &&
      checked.ProllyMerge.some((l) =>
        l.includes("prolly_nested_obj_canonical")
      ) &&
      checked.ProllyMerge.some((l) => l.includes("merkle_tamper_detection")) &&
      checked.ProllyMerge.some((l) => l.includes("zMerge3_comm")) &&
      checked.ProllyMerge.some((l) => l.includes("zMerge3_disjoint_exact")) &&
      checked.ProllyMerge.some((l) =>
        l.includes("Controls.divergent_overwrite_conflicts")
      ),
    occAndOverlayIsolated:
      checked.BitemporalStorage.some((l) =>
        l.includes("occ_stale_write_rejected")
      ) &&
      checked.BitemporalStorage.some((l) =>
        l.includes("occ_sequential_conflict_control")
      ) &&
      checked.BitemporalStorage.some((l) => l.includes("overlay_isolation")),
    referenceCoreSound:
      checked.ReferenceCore.some((l) => l.includes("evalCore_zero_fuel")) &&
      checked.ReferenceCore.some((l) =>
        l.includes("evalCore_catch_never_swallows_wait")
      ) &&
      checked.ReferenceCore.some((l) =>
        l.includes("evalCore_assuming_isolated")
      ) &&
      checked.ReferenceCore.some((l) => l.includes("evalCore_cert_sound")) &&
      checked.ReferenceCore.some((l) =>
        l.includes("bootstrap_preserves_semantics")
      ) &&
      checked.ReferenceCore.some((l) =>
        l.includes("Controls.unverified_trojan_detected")
      ),
    activeDisambigComplete:
      checked.ReferenceCore.some((l) => l.includes("active_disambig_sound")) &&
      checked.ReferenceCore.some((l) =>
        l.includes("active_disambig_complete")
      ) &&
      checked.ReferenceCore.some((l) => l.includes("active_disambig_none_iff")),
    phase4IslandsBridged: [
      "bridge1_seed_merge_preserves_outcome",
      "bridge2_commit_firstHit_outcome",
      "bridge3_teach_active_disambig",
      "bridge4_conflict_monotone_zset",
    ].filter((sym) => checked.BridgeStorage.some((l) => l.includes(sym)))
      .length,
    mutationsRejected: mutations.filter((m) => m.rejected).length,
    lionWitnessValid:
      answer.verified === true &&
      answer.vacuous === false &&
      answer.wrongClaim === false &&
      answer.distinguishingProbes.length === 1 &&
      answer.violations.length === 0,
  };

  const trackedPaths = [...leanSources, witnessPath, `${base}/phase4.mjs`];
  const inputs = Object.fromEntries(
    trackedPaths.map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const receipt = {
    study: "KERNEL.P4",
    inputs,
    results,
    mutations,
    answer,
    checked,
  };
  const log = `${JSON.stringify(receipt)}\n`;

  if (process.argv.includes("--emit")) {
    process.stdout.write(log);
  } else {
    equal(
      log,
      read(`${base}/phase4-transcript.jsonl`),
      "Receipt mismatch vs phase4-transcript.jsonl"
    );
    const database = await openProjectDatabase("factory/project.json");
    const audit = await evalLion(
      {
        missing: ["query", ["project_undefined", "?id"]],
        forecasts: [
          "query",
          ["predicts", ["quote", "KERNEL.P4"], "?q", "?value"],
        ],
        answers: [
          "query",
          ["answer", "?q", "?value", ["quote", "kernel_p4_result"]],
        ],
        claim: [
          "query",
          [
            "claim",
            ["quote", "kernel_p4_result"],
            ["quote", "kernel_p4_report"],
            "?quote",
            "?facts",
          ],
        ],
        review: [
          "query",
          [
            "research_review",
            ["quote", "KERNEL.P4"],
            ["quote", "kernel_p4_result"],
            "?learned",
            "?next",
          ],
        ],
        goal: [
          "query",
          [
            "project_link",
            ["quote", "goal"],
            ["quote", "KERNEL.V2"],
            ["quote", "research"],
            ["quote", "KERNEL.P4.result"],
          ],
        ],
      },
      { database }
    );
    equal(audit.missing, []);
    equal(audit.review.length, 1);
    equal(audit.goal, [{}]);
    equal(audit.claim.length, 1);
    equal(audit.claim[0]["?facts"], results);
    ok(
      read(".lion/research/kernel-v2/phase4.md").includes(
        audit.claim[0]["?quote"]
      )
    );
    const expected = Object.entries(results).map(([metric, value]) => ({
      "?q": { experiment: "KERNEL.P4", metric },
      "?value": value,
    }));
    equal(audit.forecasts.length, expected.length);
    equal(audit.answers.length, expected.length);
    equal(new Set(audit.forecasts), new Set(expected));
    equal(new Set(audit.answers), new Set(expected));
    console.log({
      study: "KERNEL.P4",
      forecasts: expected.length,
      missed: {},
      results,
    });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
