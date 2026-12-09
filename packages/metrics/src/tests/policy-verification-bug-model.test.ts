/**
 * Property-based tests for Lion's modular `verification-bug-model` policy
 * invariant (`policy/invariants/verification-bug-model.json`), requiring every
 * formal state-machine / TLA+ Lion specification to pair its safety/liveness
 * checks with at least one failing negative bug-model counterexample.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditStateMachineBugModel,
  collectVerificationBugModelAtoms,
  formatVerificationBugModelHint,
  verificationBugModelExtension,
} from "../policy/verification-bug-model.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const specSlugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,12}$/))
);

const buildStateMachineProgram = (
  variant:
    | "positive-only-inv"
    | "positive-bmc-only"
    | "neg-bmc-false"
    | "neg-bmc-not"
    | "neg-smt-sat"
): readonly unknown[] => {
  const baseInvariant = [
    "define",
    "safe_inv",
    [
      "proof/invariant",
      {
        init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
        invariant: [
          "lambda",
          ["s"],
          ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], 0],
        ],
        next: [
          "lambda",
          ["s", "s2"],
          [
            "=",
            ["object/get", "s2", "x"],
            ["number/add", ["object/get", "s", "x"], 1],
          ],
        ],
        vars: { x: "value/integer?" },
      },
    ],
  ];

  if (variant === "positive-only-inv") {
    return [
      "begin",
      baseInvariant,
      [{ holds: ["object/get", "safe_inv", "proved"], name: "safe" }],
    ];
  }
  if (variant === "positive-bmc-only") {
    return [
      "begin",
      baseInvariant,
      [
        "define",
        "pos_bmc",
        [
          "proof/bmc",
          {
            depth: 2,
            init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
            next: ["lambda", ["s", "s2"], ["=", ["object/get", "s2", "x"], 0]],
            property: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
            vars: { x: "value/integer?" },
          },
        ],
      ],
      [
        {
          holds: ["=", ["object/get", "pos_bmc", "proved"], true],
          name: "pos",
        },
      ],
    ];
  }
  if (variant === "neg-bmc-false") {
    return [
      "begin",
      baseInvariant,
      [
        "define",
        "bug_bmc",
        [
          "proof/bmc",
          {
            depth: 2,
            init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
            next: ["lambda", ["s", "s2"], ["=", ["object/get", "s2", "x"], -1]],
            property: [
              "lambda",
              ["s"],
              ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], 0],
            ],
            vars: { x: "value/integer?" },
          },
        ],
      ],
      [
        {
          holds: ["=", ["object/get", "bug_bmc", "proved"], false],
          name: "bug",
          traceLen: ["array/length", ["object/get", "bug_bmc", "trace"]],
        },
      ],
    ];
  }
  if (variant === "neg-bmc-not") {
    return [
      "begin",
      baseInvariant,
      [
        "define",
        "bug_bmc",
        [
          "proof/bmc",
          {
            depth: 2,
            init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
            next: ["lambda", ["s", "s2"], ["=", ["object/get", "s2", "x"], -1]],
            property: [
              "lambda",
              ["s"],
              ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], 0],
            ],
            vars: { x: "value/integer?" },
          },
        ],
      ],
      [
        {
          holds: ["boolean/not", ["object/get", "bug_bmc", "proved"]],
          name: "bug",
        },
      ],
    ];
  }
  return [
    "begin",
    baseInvariant,
    [
      "define",
      "bug_smt",
      [
        "proof/smt",
        { formula: ["quote", ["=", "x", -1]], sorts: ["quote", { x: "int" }] },
      ],
    ],
    [
      {
        holds: ["=", ["object/get", "bug_smt", "satisfiable"], true],
        name: "smt-bug",
      },
    ],
  ];
};

describe("verification-bug-model modular policy invariant", () => {
  it.prop(
    "auditStateMachineBugModel ignores non-state-machine programs and classifies positive vs negative bug-model specs accurately",
    {
      slug: specSlugArb,
      variant: Arbitrary.schema(
        Schema.Literals([
          "positive-only-inv",
          "positive-bmc-only",
          "neg-bmc-false",
          "neg-bmc-not",
          "neg-smt-sat",
        ])
      ),
    },
    ({ slug, variant }) => {
      const rel = `packages/demo/specs/${slug}-tla.lion.json`;
      expect(
        auditStateMachineBugModel(rel, ["begin", ["proof/prove", ["=", 1, 1]]])
      ).toBeUndefined();
      expect(
        auditStateMachineBugModel(rel, { module: "not-a-program", target: "x" })
      ).toBeUndefined();

      const rec = auditStateMachineBugModel(
        rel,
        buildStateMachineProgram(variant)
      );
      expect(rec).toBeDefined();
      expect(rec?.positiveModelCount).toBe(1);
      if (variant === "positive-only-inv" || variant === "positive-bmc-only") {
        expect(rec?.negativeBugModelCount).toBe(0);
      } else {
        expect(rec?.negativeBugModelCount).toBeGreaterThanOrEqual(1);
      }
    }
  );

  it.effect.prop(
    "Datalog policy flags state-machine specs missing a failing negative bug-model counterexample with kernel-verified proofs",
    {
      slug: specSlugArb,
      variant: Arbitrary.schema(
        Schema.Literals([
          "positive-only-inv",
          "positive-bmc-only",
          "neg-bmc-false",
          "neg-bmc-not",
          "neg-smt-sat",
        ])
      ),
    },
    ({ slug, variant }) =>
      Effect.gen(function* () {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-bug-model-policy-"));
        try {
          const specDir = join(tmpRoot, "packages", "demo", "specs");
          mkdirSync(specDir, { recursive: true });
          writeFileSync(
            join(specDir, `${slug}-tla.lion.json`),
            JSON.stringify(buildStateMachineProgram(variant))
          );

          const atoms = collectVerificationBugModelAtoms(tmpRoot);
          expect(atoms.length).toBe(1);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: [...atoms],
              workspacePkgs: [],
            })
          );

          const expectedPath = `packages/demo/specs/${slug}-tla.lion.json`;
          const hit = report.violations.find(
            (v) =>
              v.kind === "state-machine-missing-bug-model" &&
              v.subject === expectedPath
          );
          if (
            variant === "positive-only-inv" ||
            variant === "positive-bmc-only"
          ) {
            expect(hit).toBeDefined();
            expect(hit?.proofValid).toBe(true);
            const hint = formatVerificationBugModelHint({
              detail: hit?.detail ?? "",
              kind: "state-machine-missing-bug-model",
              subject: expectedPath,
            });
            expect(hint).toContain(expectedPath);
          } else {
            expect(hit).toBeUndefined();
          }
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "live repository passes verification-bug-model invariant with zero violations across all formal state-machine specs",
    () =>
      Effect.gen(function* () {
        expect(verificationBugModelExtension.name).toBe(
          "verification-bug-model"
        );
        const atoms = collectVerificationBugModelAtoms(REPOSITORY);
        expect(atoms.length).toBeGreaterThanOrEqual(60);

        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [...atoms],
            workspacePkgs: [],
          })
        );
        const bugModelViolations = report.violations.filter(
          (v) => v.kind === "state-machine-missing-bug-model"
        );
        expect(bugModelViolations).toEqual([]);
      })
  );
});
