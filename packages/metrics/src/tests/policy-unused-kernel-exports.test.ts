/**
 * Property-based tests and TLA+ behavioral model for the `unused-kernel-exports`
 * modular policy invariant and verified kernel `unused-kernel-exports-kernel.ts`.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { evaluate, load, newDatabase } from "../lion.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  collectUnusedKernelExportAtoms,
  extractInternalCallEdges,
  findViolatingUnreachableExports,
  unusedKernelExportsExtension,
} from "../policy/unused-kernel-exports.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  isBarrelReexportPath,
  isExportUnreachableViolation,
  isProductionTsPath,
} from "../unused-kernel-exports-kernel.ts";
import {
  emptyFacts,
  policyProgram,
  safeIdentArb,
} from "./policy-test-helpers.ts";

describe("unused-kernel-exports modular policy invariant", () => {
  it.prop(
    "kernel predicates and transitive reachability distinguish direct callers, transitive internal helpers, barrel-only re-exports, and unreachable clusters",
    {
      modSlug: safeIdentArb,
      entryFn: safeIdentArb,
      helperFn: safeIdentArb,
      deadA: safeIdentArb,
      deadB: safeIdentArb,
      grandfathered: Arbitrary.schema(Schema.Boolean),
    },
    ({ modSlug, entryFn, helperFn, deadA, deadB, grandfathered }) => {
      const eName = `entry_${entryFn}`;
      const hName = `helper_${helperFn}`;
      const dA = `deadA_${deadA}`;
      const dB = `deadB_${deadB}`;
      const target = `packages/metrics/src/${modSlug}-kernel.ts`;

      expect(isProductionTsPath(target)).toBe(true);
      expect(
        isProductionTsPath(`packages/metrics/src/${modSlug}.test.ts`)
      ).toBe(false);
      expect(
        isProductionTsPath(`packages/metrics/src/tests/${modSlug}.ts`)
      ).toBe(false);
      expect(isProductionTsPath(`packages/metrics/src/${modSlug}.d.ts`)).toBe(
        false
      );
      expect(isBarrelReexportPath("packages/core/src/barrel.ts")).toBe(true);
      expect(isBarrelReexportPath("packages/ui/src/index.ts")).toBe(true);
      expect(isBarrelReexportPath(target)).toBe(false);

      expect(isExportUnreachableViolation(true, grandfathered)).toBe(false);
      expect(isExportUnreachableViolation(false, grandfathered)).toBe(
        !grandfathered
      );

      // entryFn -> privateLoop -> helperFn (transitively reachable),
      // while deadA -> deadB (coupled unreachable cluster).
      const kernelSrc = [
        `export const ${hName} = (x: number): number => x + 1;`,
        `const privateLoop = (x: number): number => ${hName}(x);`,
        `export const ${eName} = (x: number): number => privateLoop(x);`,
        `export const ${dB} = (x: number): number => x * 2;`,
        `export const ${dA} = (x: number): number => ${dB}(x);`,
      ].join("\n");

      const edges = extractInternalCallEdges(target, kernelSrc);
      expect(edges).toContainEqual([eName, "privateLoop"]);
      expect(edges).toContainEqual(["privateLoop", hName]);
      expect(edges).toContainEqual([dA, dB]);

      const violations = findViolatingUnreachableExports(
        [eName, hName, dA, dB],
        edges,
        new Set([eName]),
        grandfathered ? new Set([dA]) : new Set()
      );
      expect(violations).toEqual(grandfathered ? [dB] : [dA, dB]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Lion Datalog transitive reachability flags unreachable exports, ignores transitively called exports and barrel re-exports, and passes cleanly on the live repo",
    {
      modSlug: safeIdentArb,
      fnSlug: safeIdentArb,
    },
    ({ modSlug, fnSlug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-unused-kern-"));
        try {
          const targetRel = `packages/metrics/src/${modSlug}-kernel.ts`;
          const liveFn = `live_${fnSlug}`;
          const transFn = `trans_${fnSlug}`;
          const deadFn = `dead_${fnSlug}`;

          mkdirSync(join(root, "specs/metrics"), { recursive: true });
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });

          writeFileSync(
            join(root, `specs/metrics/${modSlug}-kernel.lion.json`),
            JSON.stringify({
              functions: [
                { export: true, name: liveFn },
                { export: true, name: transFn },
                { export: true, name: deadFn },
              ],
              module: `metrics-${modSlug}-kernel`,
              target: targetRel,
              tier: "verified-kernel",
            })
          );
          writeFileSync(
            join(root, targetRel),
            [
              `export const ${transFn} = (x: number): number => x + 1;`,
              `const inner = (x: number): number => ${transFn}(x);`,
              `export const ${liveFn} = (x: number): number => inner(x);`,
              `export const ${deadFn} = (x: number): number => x - 1;`,
            ].join("\n")
          );
          // Production caller only calls liveFn
          writeFileSync(
            join(root, "packages/metrics/src/consumer.ts"),
            `import { ${liveFn} } from "./${modSlug}-kernel.ts";\nexport const run = () => ${liveFn}(1);\n`
          );
          // Barrel pass-through re-exporting deadFn must NOT mark deadFn reachable
          writeFileSync(
            join(root, "packages/metrics/src/index.ts"),
            `export { ${deadFn} } from "./${modSlug}-kernel.ts";\n`
          );

          const synthAtoms = collectUnusedKernelExportAtoms(root);
          const synthReport = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({ extraAtoms: synthAtoms })
          );
          const flagged = synthReport.violations.filter(
            (v) => v.kind === "unused-kernel-export"
          );
          expect(flagged.map((v) => v.subject)).toEqual([
            `${targetRel}#${deadFn}`,
          ]);
          expect(flagged[0]?.proofValid).toBe(true);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }

        const liveAtoms = collectUnusedKernelExportAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThan(200);
        const liveReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: liveAtoms })
        );
        expect(
          liveReport.violations.filter((v) => v.kind === "unused-kernel-export")
        ).toEqual([]);
        expect(unusedKernelExportsExtension.name).toBe("unused-kernel-exports");
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "TLA+ behavioral model proves shrink-only unused-kernel ratchet safety, catches injected widening via BMC, proves liveness under weak fairness, and refines abstract elimination",
    {
      initialLegacy: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 1 }))
      ),
    },
    ({ initialLegacy }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const program = [
          "begin",
          [
            "define",
            "ratchetInv",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s", ["quote", "legacy"]],
                      initialLegacy,
                    ],
                    ["=", ["object/get", "s", ["quote", "newDead"]], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "newDead"]], 0],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "legacy"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "legacy"]],
                      initialLegacy,
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Wire or prune one grandfathered legacy export
                    [
                      "and",
                      [
                        "number/greaterThan",
                        ["object/get", "s", ["quote", "legacy"]],
                        0,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "legacy"]],
                        [
                          "number/subtract",
                          ["object/get", "s", ["quote", "legacy"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "newDead"]],
                        ["object/get", "s", ["quote", "newDead"]],
                      ],
                    ],
                    // Add a new reachable verified-kernel export (preserves state)
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", ["quote", "legacy"]],
                        ["object/get", "s", ["quote", "legacy"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "newDead"]],
                        ["object/get", "s", ["quote", "newDead"]],
                      ],
                    ],
                  ],
                ],
                vars: {
                  legacy: "value/integer?",
                  newDead: "value/integer?",
                },
              },
            ],
          ],
          // Injected-bug BMC: bypassing gate adds an unreachable kernel export (newDead = 1)
          [
            "define",
            "ratchetBugBmc",
            [
              "proof/bmc",
              {
                bound: 3,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s", ["quote", "legacy"]],
                      initialLegacy,
                    ],
                    ["=", ["object/get", "s", ["quote", "newDead"]], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", ["quote", "legacy"]],
                      ["object/get", "s", ["quote", "legacy"]],
                    ],
                    [
                      "=",
                      ["object/get", "s2", ["quote", "newDead"]],
                      [
                        "number/add",
                        ["object/get", "s", ["quote", "newDead"]],
                        1,
                      ],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", ["quote", "newDead"]], 0],
                ],
                vars: {
                  legacy: "value/integer?",
                  newDead: "value/integer?",
                },
              },
            ],
          ],
          [
            "define",
            "concreteStep",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "act", ["quote", "stutter"]], "s"],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "wireLegacy"]],
                    ["number/greaterThan", "s", 0],
                  ],
                  ["number/subtract", "s", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "ratchetLive",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  ["quote", "stutter"],
                  ["quote", "wireLegacy"],
                ],
                init: ["array/make", initialLegacy],
                p: ["lambda", ["s"], ["number/greaterThan", "s", 0]],
                q: ["lambda", ["s"], ["=", "s", 0]],
                step: "concreteStep",
                wf: ["array/make", ["quote", "wireLegacy"]],
              },
            ],
          ],
          [
            "define",
            "absStep",
            [
              "lambda",
              ["a", "act"],
              [
                "cond",
                [["=", "act", ["quote", "stutter"]], "a"],
                [
                  ["and", ["=", "act", ["quote", "clearAll"]], ["=", "a", 1]],
                  0,
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "ratchetRef",
            [
              "proof/refines",
              {
                abstract: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "clearAll"],
                  ],
                  init: ["array/make", 1],
                  step: "absStep",
                },
                concrete: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "wireLegacy"],
                  ],
                  init: ["array/make", initialLegacy],
                  step: "concreteStep",
                },
                map: [
                  "lambda",
                  ["s"],
                  ["cond", [["number/greaterThan", "s", 0], 1], ["else", 0]],
                ],
              },
            ],
          ],
          {
            bmcBugProved: ["object/get", "ratchetBugBmc", ["quote", "proved"]],
            invProved: ["object/get", "ratchetInv", ["quote", "proved"]],
            invValid: [
              "proof/valid?",
              ["object/get", "ratchetInv", ["quote", "proof"]],
            ],
            liveProved: ["object/get", "ratchetLive", ["quote", "proved"]],
            liveValid: ["proof/valid?", "ratchetLive"],
            refProved: ["object/get", "ratchetRef", ["quote", "proved"]],
            refValid: ["proof/valid?", "ratchetRef"],
          },
        ];
        const outcome = yield* evaluate(lion, program, {
          database: newDatabase(lion),
        });
        expect(outcome).toMatchObject({ ok: true });
        const out = (outcome.ok ? outcome.value : {}) as Record<
          string,
          unknown
        >;
        expect(out.invProved).toBe(true);
        expect(out.invValid).toBe(true);
        expect(out.bmcBugProved).toBe(false);
        expect(out.liveProved).toBe(true);
        expect(out.liveValid).toBe(true);
        expect(out.refProved).toBe(true);
        expect(out.refValid).toBe(true);
      }),
    { arbitrary: { runs: 2 } }
  );

  it("wires unused-kernel-exports formal & TLA+ proof shards into Mission Control #proofs and docs-model", () => {
    const checks = runOpsFormalVerification(REPOSITORY, false);
    for (const reqName of [
      "unused_kernel_exports:reachability_and_grandfather_gate",
      "unused_kernel_exports:barrel_and_test_non_interference",
      "unused_kernel_exports:maintenance_closure_no_wire_churn",
      "unused_kernel_exports:smt_shrink_only_ratchet_monotonicity",
      "tla:unused_kernel_exports_shrink_only_safety",
      "tla:buggy_new_dead_kernel_export_caught",
      "tla:buggy_grandfather_widening_caught",
      "tla:unused_kernel_exports_wave_liveness",
      "tla:unused_kernel_exports_wave_refines",
    ]) {
      expect(checks.some((c) => c.name === reqName && c.holds && c.valid)).toBe(
        true
      );
    }

    const agentsModel = readFileSync(
      join(REPOSITORY, "docs-model/repo/agents.json"),
      "utf8"
    );
    const guidelinesModel = readFileSync(
      join(REPOSITORY, "docs-model/repo/guidelines.json"),
      "utf8"
    );
    expect(agentsModel).toContain(
      "policy/invariants/unused-kernel-exports.json"
    );
    expect(guidelinesModel).toContain(
      "packages/metrics/ops/proofs/unused-kernel-exports.{formal,tla}.lion.json"
    );
  });
});
