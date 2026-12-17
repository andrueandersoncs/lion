// KERNEL.P2 replay and verification harness.
// Compiles Phase 2 temporal/fairness/refinement modules together with Phase 1
// Core Spine v2 and three bridged temporal Lean modules (Cycle/Total, Behavior,
// Mode/Invariant), checks zero sorryAx, verifies five adversarial temporal
// mutations fail, runs the executable Lion witness proof, and verifies
// phase2-transcript.jsonl and factory/project.json records.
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
  ".lion/proofs/cycle/Total.lean",
  ".lion/proofs/parity/Behavior.lean",
  ".lion/proofs/mode/Invariant.lean",
  `${base}/Fiber.lean`,
  `${base}/Bilattice.lean`,
  `${base}/Temporal.lean`,
  `${base}/Fairness.lean`,
  `${base}/Refinement.lean`,
  `${base}/BridgeTemporal.lean`,
];

const phase2Names = new Set([
  "Temporal",
  "Fairness",
  "Refinement",
  "BridgeTemporal",
]);
const directory = mkdtempSync(join(tmpdir(), "lion-kernel-p2-"));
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
    if (phase2Names.has(name)) {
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

  // Five targeted adversarial temporal mutations.
  const mutations = [
    rejectMutation(
      `${base}/Temporal.lean`,
      "def SafeOp {S : Type} (sys : System S) (P : S → Prop) (X : S → Prop) (s : S) : Prop :=\n  P s ∧ ∀ t, sys.step s t → X t",
      "def SafeOp {S : Type} (sys : System S) (P : S → Prop) (X : S → Prop) (s : S) : Prop :=\n  P s ∨ ∀ t, sys.step s t → X t",
      "weakened_gfp_safety_op"
    ),
    rejectMutation(
      `${base}/Temporal.lean`,
      "def NonVacuous {S : Type} (sys : System S) : Prop :=\n  ∃ s, sys.init s",
      "def NonVacuous {S : Type} (_ : System S) : Prop :=\n  True",
      "dropped_init_nonvacuity"
    ),
    rejectMutation(
      `${base}/Fairness.lean`,
      "def WF {S : Type} (A : Action S) (tr : Trace S) : Prop :=\n  EvAlways (Enabled A) tr → ∀ n, ∃ m, n ≤ m ∧ Occurs A tr m",
      "def WF {S : Type} (_ : Action S) (_ : Trace S) : Prop :=\n  True",
      "vacuous_weak_fairness"
    ),
    rejectMutation(
      `${base}/Refinement.lean`,
      "def concActA : Action ConcState := fun s t => s = .a ∧ t = .done",
      "def concActA : Action ConcState := fun s t => (s = .a ∨ s = .b) ∧ t = .done",
      "erased_symmetry_liveness_gap"
    ),
    rejectMutation(
      `${base}/BridgeTemporal.lean`,
      "def modeToSystem {n : Nat} (g : Lion.Invariant.Graph n) : System (Fin n) where\n  init := fun i => i ∈ g.initial",
      "def modeToSystem {n : Nat} (g : Lion.Invariant.Graph n) : System (Fin n) where\n  init := fun _ => False",
      "inverted_mode_nonvacuity"
    ),
  ];

  // Executable Lion witness proof (includes live TLA+ safety & symmetry checks!).
  const witnessPath = `${base}/phase2-evidence.lion.json`;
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
    wfNotSf: [
      { id: "concrete_sym_counterexample" },
      { id: "intermittent_toggle" },
    ],
    violations: [],
  });

  const results = {
    leanZeroSorry:
      Object.keys(checked).length === 4 &&
      Object.values(checked).every(
        (ls) => ls.length > 0 && ls.every((l) => !l.includes("sorryAx"))
      ),
    fixpointsAndKInduction:
      checked.Temporal.some((l) => l.includes("lfp_fixed")) &&
      checked.Temporal.some((l) => l.includes("gfp_fixed")) &&
      checked.Temporal.some((l) => l.includes("k_induction_sound")),
    buchiLassoSound: checked.Temporal.some((l) =>
      l.includes("Lasso.lasso_accepts_buchi")
    ),
    fairnessSeparated:
      checked.Fairness.some((l) => l.includes("SF_implies_WF")) &&
      checked.Fairness.some((l) => l.includes("Controls.WF_not_implies_SF")) &&
      checked.Fairness.some((l) =>
        l.includes("Controls.fair_liveness_beats_unfair")
      ),
    symbolicRankingSound:
      checked.Fairness.some((l) => l.includes("symbolic_ranking_liveness")) &&
      checked.Fairness.some((l) =>
        l.includes("Controls.non_wellfounded_ranking_fails")
      ),
    stutterRefinementSound:
      checked.Refinement.some((l) =>
        l.includes("StutterRefinement.comp_assoc")
      ) &&
      checked.Refinement.some((l) =>
        l.includes("StutterRefinement.preserves_safety")
      ) &&
      checked.Refinement.some((l) =>
        l.includes("StutterRefinement.preserves_leadsTo")
      ),
    symmetryBoundaryProved:
      checked.Refinement.some((l) => l.includes("symmetry_preserves_safety")) &&
      checked.Refinement.some((l) =>
        l.includes("Controls.symmetry_breaks_fair_liveness")
      ),
    temporalIslandsBridged: [
      "bridge1_cycle_terminates",
      "bridge2_mode_invariant",
      "bridge3_behavior_stutter",
    ].filter((sym) => checked.BridgeTemporal.some((l) => l.includes(sym)))
      .length,
    mutationsRejected: mutations.filter((m) => m.rejected).length,
    lionWitnessValid:
      answer.verified === true &&
      answer.vacuous === false &&
      answer.wrongClaim === false &&
      answer.violations.length === 0,
  };

  const trackedPaths = [...leanSources, witnessPath, `${base}/phase2.mjs`];
  const inputs = Object.fromEntries(
    trackedPaths.map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const receipt = {
    study: "KERNEL.P2",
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
      read(`${base}/phase2-transcript.jsonl`),
      "Receipt mismatch vs phase2-transcript.jsonl"
    );
    const database = await openProjectDatabase("factory/project.json");
    const audit = await evalLion(
      {
        missing: ["query", ["project_undefined", "?id"]],
        forecasts: [
          "query",
          ["predicts", ["quote", "KERNEL.P2"], "?q", "?value"],
        ],
        answers: [
          "query",
          ["answer", "?q", "?value", ["quote", "kernel_p2_result"]],
        ],
        claim: [
          "query",
          [
            "claim",
            ["quote", "kernel_p2_result"],
            ["quote", "kernel_p2_report"],
            "?quote",
            "?facts",
          ],
        ],
        review: [
          "query",
          [
            "research_review",
            ["quote", "KERNEL.P2"],
            ["quote", "kernel_p2_result"],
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
            ["quote", "KERNEL.P2.result"],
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
      read(".lion/research/kernel-v2/phase2.md").includes(
        audit.claim[0]["?quote"]
      )
    );
    const expected = Object.entries(results).map(([metric, value]) => ({
      "?q": { experiment: "KERNEL.P2", metric },
      "?value": value,
    }));
    equal(audit.forecasts.length, expected.length);
    equal(audit.answers.length, expected.length);
    equal(new Set(audit.forecasts), new Set(expected));
    equal(new Set(audit.answers), new Set(expected));
    console.log({
      study: "KERNEL.P2",
      forecasts: expected.length,
      missed: {},
      results,
    });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
