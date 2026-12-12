/**
 * Property-based tests verifying Lion's anti-vacuity extractor gates and
 * declarative `policy/invariants/non-vacuous-proofs.json` enforcement.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  collectSpecGroundingSymbols,
  hasSyntacticReflexiveTautology,
  specTheoremCallsAnySymbol,
} from "../extract-grounding.ts";
import { verifyAndExtractSpec } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-barrel.ts";
import { load } from "../lion.ts";
import {
  collectNonVacuousProofAtoms,
  findDeprecatedProofOptionKeys,
} from "../policy/non-vacuous-proofs.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 1 }))
);

const badOptionArb = Arbitrary.schema(Schema.Literals(["bound", "sorts"]));

describe("anti-vacuity extractor gates and declarative policy invariants", () => {
  it.prop(
    "specTheoremCallsAnySymbol requires call-position or unquoted-symbol grounding and rejects lexical string/quote spoofing",
    { fnName: identArb, k: smallPosArb },
    ({ fnName, k }) => {
      const { consts, fns } = collectSpecGroundingSymbols({
        functions: [{ name: fnName }],
      });
      expect(fns.has(fnName)).toBe(true);

      // Lexical-only string data or quoted AST must NOT satisfy grounding.
      expect(
        specTheoremCallsAnySymbol(["=", fnName, fnName], fns, consts)
      ).toBe(false);
      expect(
        specTheoremCallsAnySymbol(
          ["=", ["quote", [fnName, k]], ["quote", [fnName, k]]],
          fns,
          consts
        )
      ).toBe(false);
      expect(
        specTheoremCallsAnySymbol(
          [
            "forall",
            ["?x"],
            [
              "implies",
              ["schema/fits?", "?x", "value/integer?"],
              ["=", "?x", "?x"],
            ],
          ],
          fns,
          consts
        )
      ).toBe(false);

      // Genuine call-position invocation satisfies grounding.
      expect(
        specTheoremCallsAnySymbol(
          [
            "forall",
            ["?x"],
            [
              "implies",
              ["schema/fits?", "?x", "value/integer?"],
              ["=", [fnName, "?x"], ["number/add", "?x", k]],
            ],
          ],
          fns,
          consts
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "hasSyntacticReflexiveTautology detects pre-evaluation X = X and value/equals? X X without false positives",
    { fnName: identArb, k: smallPosArb },
    ({ fnName, k }) => {
      expect(
        hasSyntacticReflexiveTautology(["=", [fnName, "?x"], [fnName, "?x"]])
      ).toBe(true);
      expect(
        hasSyntacticReflexiveTautology([
          "forall",
          ["?x"],
          [
            "implies",
            ["schema/fits?", "?x", "value/integer?"],
            ["value/equals?", [fnName, "?x"], [fnName, "?x"]],
          ],
        ])
      ).toBe(true);

      // Substantive theorem comparing call output to distinct expression is not reflexive.
      expect(
        hasSyntacticReflexiveTautology([
          "forall",
          ["?x"],
          [
            "implies",
            ["schema/fits?", "?x", "value/integer?"],
            ["=", [fnName, "?x"], ["number/add", "?x", k]],
          ],
        ])
      ).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "verifyAndExtractSpec rejects vacuous, reflexive, ungrounded, and constant-stub-surviving specs while accepting genuine falsifiable specs",
    { fnName: identArb, k: smallPosArb },
    ({ fnName, k }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const baseSpec = (
          body: unknown,
          theorems: LionModuleSpec["theorems"]
        ): LionModuleSpec => ({
          description: "Synthetic anti-vacuity test kernel",
          functions: [
            {
              body,
              doc: "Test function",
              name: fnName,
              params: [["x", "number"]],
              returns: "number",
            },
          ],
          module: `test-${fnName}`,
          target: `packages/core/src/logic/test-${fnName}.ts`,
          theorems,
          tier: "verified-kernel",
        });

        // 1. Vacuous antecedent (x > k ∧ x < k) must fail extraction.
        const vacuousRes = yield* verifyAndExtractSpec(
          lion,
          baseSpec(
            ["number/add", "x", k],
            [
              {
                goal: [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    [
                      "and",
                      ["schema/fits?", "?x", "value/integer?"],
                      ["number/greaterThan", "?x", k],
                      ["number/lessThan", "?x", k],
                    ],
                    ["=", [fnName, "?x"], 999],
                  ],
                ],
                name: "vacuous theorem",
              },
            ]
          ),
          `specs/test-${fnName}.lion.json`
        );
        expect(vacuousRes.ok).toBe(false);

        // 2. Pre-eval syntactic reflexive tautology f(?x) = f(?x) must fail extraction.
        const reflexiveRes = yield* verifyAndExtractSpec(
          lion,
          baseSpec(
            ["number/add", "x", k],
            [
              {
                goal: [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["=", [fnName, "?x"], [fnName, "?x"]],
                  ],
                ],
                name: "reflexive tautology",
              },
            ]
          ),
          `specs/test-${fnName}.lion.json`
        );
        expect(reflexiveRes.ok).toBe(false);

        // 3. Ungrounded theorem (never invokes fnName) must fail extraction.
        const ungroundedRes = yield* verifyAndExtractSpec(
          lion,
          baseSpec(
            ["number/add", "x", k],
            [
              {
                goal: [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["=", ["number/add", "?x", k], ["number/add", k, "?x"]],
                  ],
                ],
                name: "ungrounded theorem",
              },
            ]
          ),
          `specs/test-${fnName}.lion.json`
        );
        expect(ungroundedRes.ok).toBe(false);

        // 4. Constant-stub-surviving spec (fn(x) >= 0 passes even when fn is replaced by () => 0) must fail extraction.
        const stubSurvivingRes = yield* verifyAndExtractSpec(
          lion,
          baseSpec(
            [
              "cond",
              [["number/greaterThanOrEqualTo", "x", 0], "x"],
              ["else", 0],
            ],
            [
              {
                goal: [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["number/greaterThanOrEqualTo", [fnName, "?x"], 0],
                  ],
                ],
                name: "too weak: survives constant 0 stub",
              },
            ]
          ),
          `specs/test-${fnName}.lion.json`
        );
        expect(stubSurvivingRes.ok).toBe(false);
        expect(
          stubSurvivingRes.diagnostics?.some((d) =>
            d.toLowerCase().includes("constant-stub")
          )
        ).toBe(true);

        // 5. Genuine, call-grounded, non-vacuous, falsifiable theorem passes extraction with valid kernel certificate.
        const genuineRes = yield* verifyAndExtractSpec(
          lion,
          baseSpec(
            ["number/add", "x", k],
            [
              {
                goal: [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["=", [fnName, "?x"], ["number/add", "?x", k]],
                  ],
                ],
                name: "exact shift behavior",
              },
            ]
          ),
          `specs/test-${fnName}.lion.json`
        );
        expect(genuineRes.ok).toBe(true);
        expect(genuineRes.theorems).toHaveLength(1);
        expect(genuineRes.theorems[0]?.proved).toBe(true);
        expect(genuineRes.theorems[0]?.proofValid).toBe(true);
        expect(genuineRes.theorems[0]?.vacuous).not.toBe(true);
        expect(genuineRes.theorems[0]?.trivial).not.toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "policy/invariants/non-vacuous-proofs catches standalone proof sidecars, deprecated option keys, and spec tautologies with valid why proofs",
    { badOpt: badOptionArb, name: identArb },
    ({ badOpt, name }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const standalonePath = `packages/ui/${name}/formal-spec.lion.json`;
        const badOptFile = `packages/examples/${name}.json`;
        const tautSpec = `specs/${name}-kernel.lion.json`;

        const facts = emptyFacts({
          extraAtoms: [
            ["standalone_proof_file", ["quote", standalonePath], false],
            [
              "deprecated_proof_option",
              ["quote", badOptFile],
              ["quote", badOpt],
            ],
            ["spec_theorem_tautology", ["quote", tautSpec], ["quote", "taut"]],
          ],
        });
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);

        const standaloneHit = report.violations.find(
          (v) =>
            v.kind === "disconnected-standalone-proof" &&
            v.subject === standalonePath
        );
        expect(standaloneHit?.proofValid).toBe(true);

        const optHit = report.violations.find(
          (v) =>
            v.kind === "deprecated-proof-option-key" && v.subject === badOptFile
        );
        expect(optHit?.proofValid).toBe(true);

        const tautHit = report.violations.find(
          (v) =>
            v.kind === "syntactic-tautology-spec-theorem" &&
            v.subject === tautSpec
        );
        expect(tautHit?.proofValid).toBe(true);

        // Live collector test on an isolated temp repo.
        const tempRepo = mkdtempSync(join(tmpdir(), "lion-nonvac-policy-"));
        try {
          mkdirSync(join(tempRepo, "packages", "core", name), {
            recursive: true,
          });
          mkdirSync(join(tempRepo, "specs"), { recursive: true });
          const sidecar = join(
            tempRepo,
            "packages",
            "core",
            name,
            "tla-model.lion.json"
          );
          writeFileSync(
            sidecar,
            JSON.stringify([
              "proof/prove",
              { bound: 3, init: "i", next: "n", property: "p" },
            ])
          );
          const atoms = collectNonVacuousProofAtoms(tempRepo);
          expect(
            atoms.some(
              (a) => Array.isArray(a) && a[0] === "standalone_proof_file"
            )
          ).toBe(true);
          expect(
            atoms.some(
              (a) => Array.isArray(a) && a[0] === "deprecated_proof_option"
            )
          ).toBe(true);
          expect(
            findDeprecatedProofOptionKeys({
              formula: ["=", "?x", 1],
              sorts: { x: "integer" },
            })
          ).toEqual(["sorts"]);
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
