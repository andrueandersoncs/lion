// KERNEL.P3 replay and verification harness.
// Compiles all 18 Lean 4.21.0 modules (Core Spine v2 + Phase 2 Temporal +
// Phase 3 CanonicalData, ChaseEUF, CalmZSet, DeBruijnKernel, BridgeAlgebra +
// 4 bridged disconnected islands Observe, Signs, Domain, Cell), checks zero
// sorryAx, verifies 6 adversarial mutations fail, runs the executable Lion
// witness proof, and verifies phase3-transcript.jsonl and factory/project.json.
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
  `${base}/Fiber.lean`,
  `${base}/Effect.lean`,
  `${base}/Bilattice.lean`,
  `${base}/Evidence.lean`,
  `${base}/Temporal.lean`,
  `${base}/Fairness.lean`,
  `${base}/Refinement.lean`,
  ".lion/proofs/delta/Observe.lean",
  ".lion/proofs/signs/Signs.lean",
  ".lion/proofs/domain/Domain.lean",
  ".lion/proofs/cell/Cell.lean",
  `${base}/CanonicalData.lean`,
  `${base}/ChaseEUF.lean`,
  `${base}/CalmZSet.lean`,
  `${base}/DeBruijnKernel.lean`,
  `${base}/BridgeAlgebra.lean`,
];

const phase3Names = new Set([
  "CanonicalData",
  "ChaseEUF",
  "CalmZSet",
  "DeBruijnKernel",
  "BridgeAlgebra",
]);
const directory = mkdtempSync(join(tmpdir(), "lion-kernel-p3-"));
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
    if (phase3Names.has(name)) {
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

  // Six targeted adversarial mutations (one per Phase 3 pillar).
  const mutations = [
    rejectMutation(
      `${base}/CanonicalData.lean`,
      "    | none => .wait",
      "    | none => .ok .null",
      "broken_unbound_deferral"
    ),
    rejectMutation(
      `${base}/ChaseEUF.lean`,
      "def checkCongConflict (E : List (FTerm × FTerm)) (c : CongCert) (c1 c2 : Nat) : Bool :=\n  decide (c1 ≠ c2) && checkCong E c (.const c1) (.const c2)",
      "def checkCongConflict (E : List (FTerm × FTerm)) (c : CongCert) (c1 c2 : Nat) : Bool :=\n  checkCong E c (.const c1) (.const c2)",
      "weakened_rigid_conflict_check"
    ),
    rejectMutation(
      `${base}/CalmZSet.lean`,
      "def zNeg {K : Type} (a : ZSet K) : ZSet K :=\n  fun k => -a k",
      "def zNeg {K : Type} (a : ZSet K) : ZSet K :=\n  fun k => a k",
      "broken_zset_cancellation"
    ),
    rejectMutation(
      `${base}/DeBruijnKernel.lean`,
      "  | [s] => s.clause.isEmpty && checkRUPStep F s",
      "  | [s] => checkRUPStep F s",
      "forged_rup_empty_clause_bypass"
    ),
    rejectMutation(
      `${base}/DeBruijnKernel.lean`,
      "  allNonnegInt ws &&\n  let comb := combineLin ws sys",
      "  let comb := combineLin ws sys",
      "forged_farkas_dropped_nonneg"
    ),
    rejectMutation(
      `${base}/DeBruijnKernel.lean`,
      "def checkSOS (target : Poly) (terms : List (Int × Poly)) : Bool :=\n  !(terms.isEmpty) && checkSOSTerms terms && polyEq target (sosSum terms)",
      "def checkSOS (target : Poly) (terms : List (Int × Poly)) : Bool :=\n  !(terms.isEmpty) && polyEq target (sosSum terms)",
      "forged_sos_dropped_nonneg"
    ),
  ];

  // Executable Lion witness proof (exact Q, schema fitting, exists chase,
  // live Datalog WFS + LRA Farkas + SOS + CDCL RUP prove & verify).
  const witnessPath = `${base}/phase3-evidence.lion.json`;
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
    primitiveCount: 9,
    violations: [],
  });

  const results = {
    leanZeroSorry:
      Object.keys(checked).length === 5 &&
      Object.values(checked).every(
        (ls) => ls.length > 0 && ls.every((l) => !l.includes("sorryAx"))
      ),
    canonicalDataAndSchema:
      checked.CanonicalData.some((l) => l.includes("QRat.reduce_equiv")) &&
      checked.CanonicalData.some((l) => l.includes("canonFields_idempotent")) &&
      checked.CanonicalData.some((l) =>
        l.includes("canonFields_swap_distinct")
      ) &&
      checked.CanonicalData.some((l) =>
        l.includes("schema_consistent_everywhere")
      ) &&
      checked.CanonicalData.some((l) =>
        l.includes("evalLogic_complete_eq_plain")
      ),
    chaseAndEufUnified:
      checked.ChaseEUF.some((l) => l.includes("cong_sound")) &&
      checked.ChaseEUF.some((l) => l.includes("checkCong_semantic_sound")) &&
      checked.ChaseEUF.some((l) => l.includes("checkCongConflict_unsat")) &&
      checked.ChaseEUF.some((l) => l.includes("chaseStep_tgd_universal")) &&
      checked.ChaseEUF.some((l) => l.includes("chaseStep_egd_unified")) &&
      checked.ChaseEUF.some((l) => l.includes("cyclic_tgd_unbounded_depth")),
    calmZSetAndJoin:
      checked.CalmZSet.some((l) => l.includes("zAdd_neg_right")) &&
      checked.CalmZSet.some((l) => l.includes("zJoin_bilinear")) &&
      checked.CalmZSet.some((l) => l.includes("calm_monotone_confluent")) &&
      checked.CalmZSet.some((l) =>
        l.includes("Controls.nonmonotone_needs_coordination")
      ),
    allNineCheckersSound:
      checked.DeBruijnKernel.some((l) => l.includes("checkDeriv_sound")) &&
      checked.DeBruijnKernel.some((l) => l.includes("checkRUP_sound")) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("checkFarkasSplit_sound")
      ) &&
      checked.DeBruijnKernel.some((l) => l.includes("checkSOS_sound")) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("checkFinInvariant_sound")
      ) &&
      checked.DeBruijnKernel.some((l) => l.includes("checkFinRanking_sound")) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("checkFinRefinement_sound")
      ) &&
      checked.DeBruijnKernel.some((l) => l.includes("checkUnified_sound")),
    packagedAsProofKernel: checked.BridgeAlgebra.some((l) =>
      l.includes("canonical_kernel_transports_along_id")
    ),
    negativeControlsRejected:
      checked.CanonicalData.some((l) =>
        l.includes("Controls.unbound_var_must_wait")
      ) &&
      checked.ChaseEUF.some((l) =>
        l.includes("Controls.forged_congruence_rejected")
      ) &&
      checked.CalmZSet.some((l) =>
        l.includes("Controls.nonmonotone_needs_coordination")
      ) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("Controls.paradoxical_self_neg_never_certifiable")
      ) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("Controls.stratified_contradiction_never_certifiable")
      ) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("Controls.phantom_action_ranking_rejected")
      ) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("Controls.forged_rup_rejected")
      ) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("Controls.forged_farkas_negative_weight_rejected")
      ) &&
      checked.DeBruijnKernel.some((l) =>
        l.includes("Controls.forged_sos_negative_coeff_rejected")
      ) &&
      checked.BridgeAlgebra.some((l) =>
        l.includes("AllNineControls.stale_deriv_rejected")
      ) &&
      checked.BridgeAlgebra.some((l) =>
        l.includes("AllNineControls.vacuous_invariant_rejected")
      ),
    algebraIslandsBridged: [
      "bridge1_observe_zset",
      "bridge2_signs_farkas",
      "bridge3_domain_deferral",
      "bridge4_cell_bind",
    ].filter((sym) => checked.BridgeAlgebra.some((l) => l.includes(sym)))
      .length,
    mutationsRejected: mutations.filter((m) => m.rejected).length,
    lionWitnessValid:
      answer.verified === true &&
      answer.vacuous === false &&
      answer.wrongClaim === false &&
      answer.primitiveCount === 9 &&
      answer.violations.length === 0,
  };

  const trackedPaths = [...leanSources, witnessPath, `${base}/phase3.mjs`];
  const inputs = Object.fromEntries(
    trackedPaths.map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const receipt = {
    study: "KERNEL.P3",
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
      read(`${base}/phase3-transcript.jsonl`),
      "Receipt mismatch vs phase3-transcript.jsonl"
    );
    const database = await openProjectDatabase("factory/project.json");
    const audit = await evalLion(
      {
        missing: ["query", ["project_undefined", "?id"]],
        forecasts: [
          "query",
          ["predicts", ["quote", "KERNEL.P3"], "?q", "?value"],
        ],
        answers: [
          "query",
          ["answer", "?q", "?value", ["quote", "kernel_p3_result"]],
        ],
        claim: [
          "query",
          [
            "claim",
            ["quote", "kernel_p3_result"],
            ["quote", "kernel_p3_report"],
            "?quote",
            "?facts",
          ],
        ],
        review: [
          "query",
          [
            "research_review",
            ["quote", "KERNEL.P3"],
            ["quote", "kernel_p3_result"],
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
            ["quote", "KERNEL.P3.result"],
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
      read(".lion/research/kernel-v2/phase3.md").includes(
        audit.claim[0]["?quote"]
      )
    );
    const expected = Object.entries(results).map(([metric, value]) => ({
      "?q": { experiment: "KERNEL.P3", metric },
      "?value": value,
    }));
    equal(audit.forecasts.length, expected.length);
    equal(audit.answers.length, expected.length);
    equal(new Set(audit.forecasts), new Set(expected));
    equal(new Set(audit.answers), new Set(expected));
    console.log({
      study: "KERNEL.P3",
      forecasts: expected.length,
      missed: {},
      results,
    });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
