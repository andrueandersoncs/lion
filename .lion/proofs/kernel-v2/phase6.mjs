// KERNEL.P6 replay and verification harness.
// Compiles all 46 Lean 4.21.0 modules (22 kernel-v2 modules + 24 bridged prior
// modules) in one unified build, verifies zero sorryAx / ofReduceBool /
// trustCompiler across all 46 modules (and zero Classical.choice in ExtendedCore),
// rejects 9 adversarial Phase 6 mutations across CheckerSoundnessV2, ExtendedCore,
// and BridgeRemaining, runs the live executable Lion witness proof, and verifies
// phase6-transcript.jsonl and factory/project.json.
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

// Unified 46-module build: 24 bridged prior modules + 22 kernel-v2 modules.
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
  ".lion/proofs/judgment/Judgment.lean",
  ".lion/proofs/dialogue/Dialogue.lean",
  ".lion/proofs/reopen/Reopen.lean",
  ".lion/proofs/cuts/Cuts.lean",
  ".lion/proofs/optima/Optima.lean",
  ".lion/proofs/trace/Trace.lean",
  ".lion/proofs/orbits/Orbits.lean",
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
  `${base}/CheckerSoundnessV2.lean`,
  `${base}/ExtendedCore.lean`,
  `${base}/BridgeRemaining.lean`,
];

const phase6Names = new Set([
  "CheckerSoundnessV2",
  "ExtendedCore",
  "BridgeRemaining",
]);
const zeroChoiceNames = new Set(["ExtendedCore", "BridgeRemaining"]);
const directory = mkdtempSync(join(tmpdir(), "lion-kernel-p6-"));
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
      if (zeroChoiceNames.has(name)) {
        ok(
          !line.includes("Classical.choice"),
          `Unexpected Classical.choice in ${file}: ${line}`
        );
      }
    }
    if (phase6Names.has(name)) {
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

  // Nine targeted adversarial Phase 6 mutations across CheckerSoundnessV2, ExtendedCore, and BridgeRemaining.
  const mutations = [
    rejectMutation(
      `${base}/CheckerSoundnessV2.lean`,
      "    (QRatExt.ltB comb.2.1 QRatExt.zero || (comb.2.2 && QRat.leB comb.2.1 QRatExt.zero))",
      "    (QRatExt.ltB comb.2.1 QRatExt.zero || QRat.leB comb.2.1 QRatExt.zero)",
      "strict_farkas_allows_zero_rhs_without_strict"
    ),
    rejectMutation(
      `${base}/CheckerSoundnessV2.lean`,
      "    let geIneq : RatLinIneq := ⟨intVecToRat (coeffs.map (- ·)), QRat.ofInt (-(k + 1)), false⟩",
      "    let geIneq : RatLinIneq := ⟨intVecToRat (coeffs.map (- ·)), QRat.ofInt (-(k + 2)), false⟩",
      "linSplit_drops_gap_bound"
    ),
    rejectMutation(
      `${base}/CheckerSoundnessV2.lean`,
      "  | (c, _) :: rest => QRat.leB QRatExt.zero c && checkSosMultiTerms rest",
      "  | (_, _) :: rest => checkSosMultiTerms rest",
      "sos_multi_drops_nonneg_coeff"
    ),
    rejectMutation(
      `${base}/CheckerSoundnessV2.lean`,
      "  decide (0 < k) &&\n  anyBelow fs.bound fs.initB &&",
      "  true &&\n  anyBelow fs.bound fs.initB &&",
      "kInd_drops_k_pos_guard"
    ),
    rejectMutation(
      `${base}/CheckerSoundnessV2.lean`,
      "  wrapStep : sys.step (l.loopAt (l.loopLen - 1)) l.loopHead",
      "  wrapStep : True",
      "lasso_drops_wraparound_step"
    ),
    rejectMutation(
      `${base}/ExtendedCore.lean`,
      "            (other, { st2 with thunks := listSet st2.thunks addr { slot with state := .unforced } })",
      "            (other, { st2 with thunks := listSet st2.thunks addr { slot with state := .forcing } })",
      "thunk_leaves_forcing_on_error"
    ),
    rejectMutation(
      `${base}/ExtendedCore.lean`,
      "  | (.wait, st1) => (.wait, st1)\n  | (.outOfFuel, st1) => (.outOfFuel, st1)\n  | (.blocked, st1) => (.blocked, st1)",
      "  | (.wait, st1) => (.ok (.data .null), st1)\n  | (.outOfFuel, st1) => (.outOfFuel, st1)\n  | (.blocked, st1) => (.blocked, st1)",
      "handle_swallows_wait_steering"
    ),
    rejectMutation(
      `${base}/ExtendedCore.lean`,
      '          | some true => (.err "linear-continuation-reused", st2)',
      "          | some true => evalExt fuel w st2 (bindEEnv kEnv kVar argVal) kBody",
      "oneshot_allows_double_resume"
    ),
    rejectMutation(
      `${base}/BridgeRemaining.lean`,
      "  | .blocked => .blocked",
      "  | .blocked => .ok false",
      "judgment_blocked_not_steering"
    ),
  ];

  // Live executable Lion witness exercising Batch B + Phase 6 capabilities end-to-end.
  const witnessPath = `${base}/phase6-evidence.lion.json`;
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
    bitempOpenHits: 1,
    combineVerified: true,
    disStructProbe: "p1",
    effThunkAndRet: 122,
    eufVerified: true,
    k1Status: "counterexample",
    k2Verified: true,
    liaGcdVerified: true,
    matchRich: ["dup-eq", "lt-guard", 9],
    mutRec: [true, true],
    smtVerified: true,
    sosVerified: true,
  });

  const chkLines = checked.CheckerSoundnessV2 ?? [];
  const extLines = checked.ExtendedCore ?? [];
  const brLines = checked.BridgeRemaining ?? [];
  const countThms = (lines) => lines.filter((l) => l.startsWith("'")).length;
  const hasSym = (lines, sym) => lines.some((l) => l.includes(sym));

  const results = {
    leanZeroSorry:
      countThms(chkLines) === 19 &&
      countThms(extLines) === 15 &&
      countThms(brLines) === 9 &&
      [...chkLines, ...extLines, ...brLines].every(
        (l) => !l.includes("sorryAx")
      ) &&
      [...extLines, ...brLines].every((l) => !l.includes("Classical.choice")),
    unifiedBuildModules: leanSources.length,
    rationalFarkasAndSosSound:
      hasSym(chkLines, "checkFarkasRat_sound") &&
      hasSym(chkLines, "checkFarkasSplitRat_sound") &&
      hasSym(chkLines, "mpEq_sound") &&
      hasSym(chkLines, "checkSosMultiRat_sound") &&
      hasSym(chkLines, "Controls.strict_farkas_refutes_boundary") &&
      hasSym(chkLines, "Controls.gcd_linSplit_refutes_unbounded_parity") &&
      hasSym(chkLines, "Controls.sos_multivariate_rat_sound"),
    dpllTAndTemporalClosure:
      hasSym(chkLines, "checkDpllT_sound") &&
      hasSym(chkLines, "dpllT_farkas_lemma_valid") &&
      hasSym(chkLines, "dpllT_euf_lemma_valid") &&
      hasSym(chkLines, "dpllT_farkasSplit_lemma_valid") &&
      hasSym(chkLines, "dpllT_euf_eq_lemma_valid") &&
      hasSym(chkLines, "checkFinKInduction_sound") &&
      hasSym(chkLines, "sf_ranking_liveness") &&
      hasSym(chkLines, "ValidLasso.toRun") &&
      hasSym(chkLines, "lasso_run_accepts_buchi") &&
      hasSym(chkLines, "Controls.kInd_2_beats_1") &&
      hasSym(chkLines, "Controls.sf_solves_intermittent_toggle") &&
      hasSym(chkLines, "Controls.forged_lasso_rejected"),
    extendedCoreSemanticsProved:
      hasSym(extLines, "evalValEq_obj_key_order_invariant") &&
      hasSym(extLines, "evalExt_zero_fuel") &&
      hasSym(extLines, "evalExt_deterministic") &&
      hasSym(extLines, "evalExt_catch_preserves_steering") &&
      hasSym(extLines, "evalExt_handle_preserves_steering") &&
      hasSym(extLines, "evalExt_handle_return_clause") &&
      hasSym(extLines, "evalExt_assuming_world_isolated") &&
      hasSym(extLines, "evalExt_rule_fires_when_supported") &&
      hasSym(extLines, "evalExt_thunk_cycle_rejected") &&
      hasSym(extLines, "evalExt_thunk_memo_once") &&
      hasSym(extLines, "evalExt_thunk_error_not_memoized") &&
      hasSym(
        extLines,
        "Controls.oneshot_resume_succeeds_and_doubleshot_rejected"
      ) &&
      hasSym(extLines, "Controls.letrec_mutual_even_odd_terminates") &&
      hasSym(extLines, "Controls.nonlinear_pattern_and_guard_fallthrough") &&
      hasSym(extLines, "Controls.handle_return_clause_transforms_result"),
    sevenPriorBridgesUnified:
      hasSym(brLines, "bridge1_judgment_blocked_stops_and_steers") &&
      hasSym(brLines, "bridge1_judgment_failure_short_circuits") &&
      hasSym(brLines, "bridge2_dialogue_comp_equiv") &&
      hasSym(brLines, "bridge2_dialogue_comp_replay") &&
      hasSym(brLines, "bridge3_reopen_wait_steers_and_replays") &&
      hasSym(brLines, "bridge4_cuts_valid_is_always_invariant") &&
      hasSym(brLines, "bridge5_optima_certifies_all_best") &&
      hasSym(brLines, "bridge6_trace_verify_and_budget") &&
      hasSym(brLines, "bridge7_orbits_representative_completeness"),
    mutationsRejected: mutations.filter((m) => m.rejected).length,
    lionWitnessValid:
      answer.liaGcdVerified === true &&
      answer.eufVerified === true &&
      answer.smtVerified === true &&
      answer.sosVerified === true &&
      answer.combineVerified === true &&
      answer.k1Status === "counterexample" &&
      answer.k2Verified === true &&
      answer.effThunkAndRet === 122 &&
      answer.disStructProbe === "p1" &&
      answer.bitempOpenHits === 1,
  };

  const trackedPaths = [...leanSources, witnessPath, `${base}/phase6.mjs`];
  const inputs = Object.fromEntries(
    trackedPaths.map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const receipt = {
    study: "KERNEL.P6",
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
      read(`${base}/phase6-transcript.jsonl`),
      "Receipt mismatch vs phase6-transcript.jsonl"
    );
    const database = await openProjectDatabase("factory/project.json");
    const audit = await evalLion(
      {
        missing: ["query", ["project_undefined", "?id"]],
        forecasts: [
          "query",
          ["predicts", ["quote", "KERNEL.P6"], "?q", "?value"],
        ],
        answers: [
          "query",
          ["answer", "?q", "?value", ["quote", "kernel_p6_result"]],
        ],
        claim: [
          "query",
          [
            "claim",
            ["quote", "kernel_p6_result"],
            ["quote", "kernel_p6_report"],
            "?quote",
            "?facts",
          ],
        ],
        review: [
          "query",
          [
            "research_review",
            ["quote", "KERNEL.P6"],
            ["quote", "kernel_p6_result"],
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
            ["quote", "KERNEL.P6.result"],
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
      read(".lion/research/kernel-v2/phase6.md").includes(
        audit.claim[0]["?quote"]
      )
    );
    const expected = Object.entries(results).map(([metric, value]) => ({
      "?q": { experiment: "KERNEL.P6", metric },
      "?value": value,
    }));
    equal(audit.forecasts.length, expected.length);
    equal(audit.answers.length, expected.length);
    equal(new Set(audit.forecasts), new Set(expected));
    equal(new Set(audit.answers), new Set(expected));
    console.log({
      study: "KERNEL.P6",
      forecasts: expected.length,
      missed: {},
      results,
    });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
