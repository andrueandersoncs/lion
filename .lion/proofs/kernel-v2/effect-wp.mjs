// KERNEL.P5 replay and verification harness.
// Compiles all 36 Lean 4.21.0 modules (all 19 kernel-v2 modules + all 17 bridged
// prior modules) in one unified build, verifies zero sorryAx and zero Classical.choice
// in EffectWP.lean, checks 6 adversarial Phase 5 mutations fail, runs the live
// executable Lion witness proof, and verifies effect-wp-transcript.jsonl and
// factory/project.json.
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

// Unified 36-module build: all 17 bridged prior modules + all 19 kernel-v2 modules.
const leanSources = [
  ".lion/proofs/unified/Core.lean",
  ".lion/proofs/unified/Outcomes.lean",
  ".lion/proofs/signed/Signed.lean",
  ".lion/proofs/strategy/Strategy.lean",
  ".lion/proofs/authority/Authority.lean",
  ".lion/proofs/requests/Scoped.lean",
  ".lion/proofs/parity/Behavior.lean",
  ".lion/proofs/cycle/Total.lean",
  ".lion/proofs/mode/Invariant.lean",
  ".lion/proofs/delta/Observe.lean",
  ".lion/proofs/signs/Signs.lean",
  ".lion/proofs/domain/Domain.lean",
  ".lion/proofs/cell/Cell.lean",
  ".lion/proofs/seed/Seed.lean",
  ".lion/proofs/commit/Commit.lean",
  ".lion/proofs/disclosure/Teach.lean",
  ".lion/proofs/conflict/Conflict.lean",
  `${base}/Fiber.lean`,
  `${base}/Effect.lean`,
  `${base}/Bilattice.lean`,
  `${base}/Evidence.lean`,
  `${base}/BridgeIslands.lean`,
  `${base}/Temporal.lean`,
  `${base}/Fairness.lean`,
  `${base}/Refinement.lean`,
  `${base}/BridgeTemporal.lean`,
  `${base}/CanonicalData.lean`,
  `${base}/ChaseEUF.lean`,
  `${base}/CalmZSet.lean`,
  `${base}/DeBruijnKernel.lean`,
  `${base}/BridgeAlgebra.lean`,
  `${base}/BitemporalStorage.lean`,
  `${base}/ProllyMerge.lean`,
  `${base}/ReferenceCore.lean`,
  `${base}/BridgeStorage.lean`,
  `${base}/EffectWP.lean`,
];

const phase5Names = new Set(["EffectWP"]);
const directory = mkdtempSync(join(tmpdir(), "lion-kernel-p5-"));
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
      if (phase5Names.has(name)) {
        ok(
          !line.includes("Classical.choice"),
          `Unexpected Classical.choice in ${file}: ${line}`
        );
      }
    }
    if (phase5Names.has(name)) {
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

  // Six targeted adversarial Phase 5 mutations across WP, bridges, recursion, and holes.
  const mutations = [
    rejectMutation(
      `${base}/EffectWP.lean`,
      "    onErr := fun e s => wpComp (alg.toEffectAlg E) (h e) P s\n    onWait := P.abort.onWait\n    onOutOfFuel := P.abort.onOutOfFuel",
      "    onErr := fun e s => wpComp (alg.toEffectAlg E) (h e) P s\n    onWait := P.abort.onWait\n    onOutOfFuel := fun _ => True",
      "swallowed_fuel_in_wpComp_catch"
    ),
    rejectMutation(
      `${base}/EffectWP.lean`,
      "  step := fun c K w => (∃ r v, I.step c w r v) ∧ ∀ r v, I.step c w r v → K r v",
      "  step := fun c K w => ∀ r v, I.step c w r v → K r v",
      "dropped_availability_in_mustAlg"
    ),
    rejectMutation(
      `${base}/EffectWP.lean`,
      "    onOutOfFuel := fun _ => False\n    onBlocked := fun _ => False\n  }",
      "    onOutOfFuel := fun _ => False\n    onBlocked := fun _ => True\n  }",
      "vacuous_mustOk_accepts_blocked"
    ),
    rejectMutation(
      `${base}/EffectWP.lean`,
      "    spec.pre j ∧ rank j < bound ∧",
      "    spec.pre j ∧ rank j ≤ bound ∧",
      "broken_rec_ranking_bound"
    ),
    rejectMutation(
      `${base}/EffectWP.lean`,
      "  | .specHole _ _ _ _ => False",
      "  | .specHole _ _ _ _ => True",
      "hole_marked_executable"
    ),
    rejectMutation(
      `${base}/EffectWP.lean`,
      "def putRel {V : Type} (x : V) (_s0 s1 : V) : Prop := s1 = x",
      "def putRel {V : Type} (_x : V) (s0 s1 : V) : Prop := s1 = s0",
      "broken_forward_put_rel"
    ),
    rejectMutation(
      `${base}/EffectWP.lean`,
      "def certifiesSafe (b : Bel) : Prop := b.lo ∧ b.hi",
      "def certifiesSafe (b : Bel) : Prop := b.lo",
      "conflict_certifies_safe"
    ),
  ];

  // Live executable Lion witness exercising `prove wp`, `prove refine`, and `verify`.
  const witnessPath = `${base}/effect-wp-evidence.lion.json`;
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
    f91Verified: true,
    holeExecutable: false,
    holeFilledVerified: true,
    holeStatus: "incomplete",
    holeTruth: { $bel: [false, true] },
    putGetVerified: true,
    stateRelVerified: true,
    totalDoubleVerified: true,
    uncatchableFuelStatus: "counterexample",
    vacuousPreStatus: "vacuous",
    wrongStateStatus: "counterexample",
    wrongStateTruth: { $bel: [false, false] },
  });

  const wpLines = checked.EffectWP ?? [];
  const hasSym = (sym) => wpLines.some((l) => l.includes(sym));

  const results = {
    leanZeroSorry:
      wpLines.length === 47 &&
      wpLines.every(
        (l) => !(l.includes("sorryAx") || l.includes("Classical.choice"))
      ),
    unifiedBuildModules: leanSources.length,
    wpCompositionAndBridge:
      hasSym("wpComp_mono") &&
      hasSym("wpComp_bind") &&
      hasSym("wpComp_catch") &&
      hasSym("comp_left") &&
      hasSym("comp_right") &&
      hasSym("wpComp_must_iff_tree_must") &&
      hasSym("wpComp_may_iff_tree_may") &&
      hasSym("wpComp_fiber_transport") &&
      hasSym("wpCompB_consistent") &&
      hasSym("wpCompB_monoK") &&
      hasSym("joinK_comm") &&
      hasSym("joinK_lub") &&
      hasSym("joinK_T_F_eq_C") &&
      hasSym("certifiesSafe_iff_certifies_and_consistent") &&
      hasSym("not_certifiesSafe_C") &&
      hasSym("certifiesSafe_monoK_consistent"),
    handlerSoundAndLaws:
      hasSym("wpComp_linear_sound") &&
      hasSym("wpComp_fuel_sound") &&
      hasSym("wpState_sound") &&
      hasSym("wpStateRel_sound") &&
      hasSym("state_law_get_put") &&
      hasSym("state_law_get_get") &&
      hasSym("state_law_put_put") &&
      hasSym("state_law_put_get") &&
      hasSym("wpThunk_sound") &&
      hasSym("wpAssuming_sound"),
    recursionPetrolAndTotal:
      hasSym("rec_petrol_sound") &&
      hasSym("rec_total_correct") &&
      hasSym("f91_inv") &&
      hasSym("f91_petrol_sound") &&
      hasSym("sumTo_total_correct"),
    specHolesAndRefinement:
      hasSym("MixComp.wpMix_mono") &&
      hasSym("MixComp.wpMix_bind") &&
      hasSym("MixComp.fill_hole_refines") &&
      hasSym("MixComp.extract_linear_sound") &&
      hasSym("MixComp.forward_put_step_sound") &&
      hasSym("MixComp.forward_get_step_sound"),
    negativeControlsProved:
      hasSym("Controls.nonMonotone_breaks_comp_right") &&
      hasSym("Controls.vacuous_allPT_accepts_blocked") &&
      hasSym("Controls.swallowed_fuel_breaks_wpCatch") &&
      hasSym("Controls.wrong_f91_spec_refuted") &&
      hasSym("Controls.unfilled_hole_not_executable") &&
      hasSym("Controls.certifiesSafe_refutes_conflict_monoK"),
    mutationsRejected: mutations.filter((m) => m.rejected).length,
    lionWitnessValid:
      answer.stateRelVerified === true &&
      answer.wrongStateStatus === "counterexample" &&
      answer.putGetVerified === true &&
      answer.f91Verified === true &&
      answer.totalDoubleVerified === true &&
      answer.uncatchableFuelStatus === "counterexample" &&
      answer.vacuousPreStatus === "vacuous" &&
      answer.holeStatus === "incomplete" &&
      answer.holeExecutable === false &&
      answer.holeFilledVerified === true,
  };

  const trackedPaths = [...leanSources, witnessPath, `${base}/effect-wp.mjs`];
  const inputs = Object.fromEntries(
    trackedPaths.map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const receipt = {
    study: "KERNEL.P5",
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
      read(`${base}/effect-wp-transcript.jsonl`),
      "Receipt mismatch vs effect-wp-transcript.jsonl"
    );
    const database = await openProjectDatabase("factory/project.json");
    const audit = await evalLion(
      {
        missing: ["query", ["project_undefined", "?id"]],
        forecasts: [
          "query",
          ["predicts", ["quote", "KERNEL.P5"], "?q", "?value"],
        ],
        answers: [
          "query",
          ["answer", "?q", "?value", ["quote", "kernel_p5_result"]],
        ],
        claim: [
          "query",
          [
            "claim",
            ["quote", "kernel_p5_result"],
            ["quote", "kernel_p5_report"],
            "?quote",
            "?facts",
          ],
        ],
        review: [
          "query",
          [
            "research_review",
            ["quote", "KERNEL.P5"],
            ["quote", "kernel_p5_result"],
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
            ["quote", "KERNEL.P5.result"],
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
      read(".lion/research/kernel-v2/phase5.md").includes(
        audit.claim[0]["?quote"]
      )
    );
    const expected = Object.entries(results).map(([metric, value]) => ({
      "?q": { experiment: "KERNEL.P5", metric },
      "?value": value,
    }));
    equal(audit.forecasts.length, expected.length);
    equal(audit.answers.length, expected.length);
    equal(new Set(audit.forecasts), new Set(expected));
    equal(new Set(audit.answers), new Set(expected));
    console.log({
      study: "KERNEL.P5",
      forecasts: expected.length,
      missed: {},
      results,
    });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
