// KERNEL.P1 replay and verification harness.
// Compiles Core Spine v2 together with five previously separate Lean islands,
// checks zero sorryAx / zero unexpected axioms, verifies five adversarial Lean
// mutations fail, runs the executable Lion witness proof, and verifies pinned
// receipts and factory/project.json records.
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
  ".lion/proofs/authority/Authority.lean",
  ".lion/proofs/requests/Scoped.lean",
  ".lion/proofs/parity/Behavior.lean",
  `${base}/Fiber.lean`,
  `${base}/Effect.lean`,
  `${base}/Bilattice.lean`,
  `${base}/Evidence.lean`,
  `${base}/BridgeIslands.lean`,
];

const directory = mkdtempSync(join(tmpdir(), "lion-kernel-v2-"));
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
    if (file.startsWith(base)) {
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

  // Five targeted adversarial mutations across all four pillars + scoping restoration.
  const mutations = [
    rejectMutation(
      `${base}/Fiber.lean`,
      "| .dynamicEval => False",
      "| .dynamicEval => True",
      "weakened_eval_guard"
    ),
    rejectMutation(
      `${base}/Effect.lean`,
      "  | .done (.err e), h => h e\n  | .done .wait, _ => .done .wait\n  | .done .outOfFuel, _ => .done .outOfFuel",
      "  | .done (.err e), h => h e\n  | .done .wait, _ => .done .wait\n  | .done .outOfFuel, _ => .done .blocked",
      "collapsed_fuel_steering"
    ),
    rejectMutation(
      `${base}/Bilattice.lean`,
      "def Consistent (b : Bel) : Prop := b.lo → b.hi",
      "def Consistent (_ : Bel) : Prop := True",
      "dropped_bilattice_consistency"
    ),
    rejectMutation(
      `${base}/Evidence.lean`,
      "| .vacuous _, _ => false",
      "| .vacuous _, _ => true",
      "accepted_vacuous_cert"
    ),
    rejectMutation(
      `${base}/Effect.lean`,
      "  (r, w)",
      "  (r, edit w)",
      "leaked_assuming_world"
    ),
  ];

  // Executable Lion witness proof.
  const witnessPath = `${base}/evidence.lion.json`;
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
    leakedTiers: [{ t: "host" }, { t: "weakSafe" }],
    certifiedBel: [{ n: "T" }],
    acceptedCerts: [{ id: "validLive" }],
    violations: [],
  });

  const results = {
    leanZeroSorry:
      Object.keys(checked).length === 5 &&
      Object.values(checked).every(
        (ls) => ls.length > 0 && ls.every((l) => !l.includes("sorryAx"))
      ),
    fiberCategoryLaws:
      checked.Fiber.some((l) => l.includes("Morphism.interfaces")) &&
      checked.Fiber.some((l) => l.includes("Morphism.must_map")) &&
      checked.Fiber.some((l) => l.includes("Controls.eval_gated")),
    steeringUncatchable:
      checked.Effect.some((l) => l.includes("catch_never_swallows_fuel")) &&
      checked.Effect.some((l) => l.includes("Controls.swallowedSteering")),
    linearOneShot:
      checked.Effect.some((l) => l.includes("linear_at_most_once")) &&
      checked.Effect.some((l) => l.includes("Controls.multiShotLeak")),
    derivedHandlersCount: [
      "catch_never_swallows_wait",
      "get_after_put",
      "thunk_memo_once",
      "assuming_restores_world",
      "fuel_sufficient",
    ].filter((sym) => checked.Effect.some((l) => l.includes(sym))).length,
    bilatticeHoleSound:
      checked.Bilattice.some((l) => l.includes("hole_completion_sound")) &&
      checked.Bilattice.some((l) => l.includes("hole_blocks_proof")) &&
      checked.Bilattice.some((l) => l.includes("Controls.holeFalseCertainty")),
    evidenceDeBruijnSound:
      checked.Evidence.some((l) => l.includes("Canonical.checkCert_sound")) &&
      checked.Evidence.some((l) =>
        l.includes("Canonical.Controls.vacuous_rejected")
      ) &&
      checked.Evidence.some((l) =>
        l.includes("Canonical.Controls.stale_world_rejected")
      ),
    islandsReunified: [
      "island1_core_conservative",
      "island2_signed_wfs_consistent",
      "island3_authority_greatest",
      "island4_scoped_under_embed",
      "island5_behavior_linear_embed",
    ].filter((sym) => checked.BridgeIslands.some((l) => l.includes(sym)))
      .length,
    mutationsRejected: mutations.filter((m) => m.rejected).length,
    lionWitnessValid:
      answer.verified === true &&
      answer.vacuous === false &&
      answer.wrongClaim === false &&
      answer.violations.length === 0,
  };

  const trackedPaths = [...leanSources, witnessPath, `${base}/replay.mjs`];
  const inputs = Object.fromEntries(
    trackedPaths.map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const receipt = {
    study: "KERNEL.P1",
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
      read(`${base}/transcript.jsonl`),
      "Receipt mismatch vs transcript.jsonl"
    );
    const database = await openProjectDatabase("factory/project.json");
    const audit = await evalLion(
      {
        missing: ["query", ["project_undefined", "?id"]],
        forecasts: [
          "query",
          ["predicts", ["quote", "KERNEL.P1"], "?q", "?value"],
        ],
        answers: [
          "query",
          ["answer", "?q", "?value", ["quote", "kernel_p1_result"]],
        ],
        claim: [
          "query",
          [
            "claim",
            ["quote", "kernel_p1_result"],
            ["quote", "kernel_p1_report"],
            "?quote",
            "?facts",
          ],
        ],
        review: [
          "query",
          [
            "research_review",
            ["quote", "KERNEL.P1"],
            ["quote", "kernel_p1_result"],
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
            ["quote", "KERNEL.P1.result"],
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
      read(".lion/research/kernel-v2/phase1.md").includes(
        audit.claim[0]["?quote"]
      )
    );
    const expected = Object.entries(results).map(([metric, value]) => ({
      "?q": { experiment: "KERNEL.P1", metric },
      "?value": value,
    }));
    equal(audit.forecasts.length, expected.length);
    equal(audit.answers.length, expected.length);
    equal(new Set(audit.forecasts), new Set(expected));
    equal(new Set(audit.answers), new Set(expected));
    console.log({
      study: "KERNEL.P1",
      forecasts: expected.length,
      missed: {},
      results,
    });
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
