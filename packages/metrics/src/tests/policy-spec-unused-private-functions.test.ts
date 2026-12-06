/**
 * Property-based and formal TLA+/proof tests for unused non-exported helper
 * functions in the unified private liveness fixpoint
 * (`spec-unused-symbols-kernel.ts`, `spec-unused-symbols.ts`), wired into both
 * `validateSpecExpressions` (`bun run extract`) and `spec-unused-symbols`
 * (`bun run policy`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { evaluate, load, newDatabase } from "../lion.ts";
import {
  collectSpecUnusedSymbols,
  specUnusedSymbolsExtension,
} from "../policy/spec-unused-symbols.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  findUnusedSpecSymbols,
  formatUnusedSpecSymbolDiagnostic,
} from "../spec-unused-symbols.ts";
import { shouldFlagUnusedFunction } from "../spec-unused-symbols-kernel.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("unused non-exported helper functions: unified private liveness fixpoint", () => {
  it.effect.prop(
    "flags non-exported helper functions via unified const+function liveness fixpoint across cycles, chains, exportNames, classes, statements, theorems, and policy/extractor gates",
    {
      constBase: identArb,
      fnBase: identArb,
      impBase: identArb,
      isExported: Schema.Boolean,
      peerBase: identArb,
      underscorePrefix: Schema.Boolean,
      usageMode: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "self-recursive-dead",
          "mutual-cycle-dead",
          "exported-fn-call",
          "top-level-statement",
          "export-names",
          "theorem-goal",
          "class-method",
          "const-to-fn-chain",
          "typeof-type-ref",
        ])
      ),
    },
    ({
      constBase,
      fnBase,
      impBase,
      isExported,
      peerBase,
      underscorePrefix,
      usageMode,
    }) =>
      Effect.gen(function* () {
        const targetFn = underscorePrefix
          ? `_helper_${fnBase}`
          : `helper_${fnBase}`;
        const peerFn = `peer_${peerBase}`;
        const privConst = `PRIV_${constBase}`;
        const depImp = `dep_${impBase}`;

        // Verified kernel predicate: unlike constants, leading `_` does not exempt dead functions.
        expect(shouldFlagUnusedFunction(`_${fnBase}`, false, false)).toBe(true);
        expect(shouldFlagUnusedFunction(fnBase, true, false)).toBe(false);
        expect(shouldFlagUnusedFunction(fnBase, false, true)).toBe(false);

        const imports: Record<string, unknown>[] = [];
        const constants: Record<string, unknown>[] = [];
        const functions: Record<string, unknown>[] = [];
        const classes: Record<string, unknown>[] = [];
        const statements: unknown[] = [];
        const exportNames: string[] = [];
        const theorems: Record<string, unknown>[] = [];
        const interfaces: Record<string, string> = {};

        if (usageMode === "self-recursive-dead") {
          functions.push({
            body: ["return", [targetFn]],
            export: isExported,
            name: targetFn,
            params: [],
            returns: "number",
            runtimeOnly: true,
          });
        } else if (usageMode === "mutual-cycle-dead") {
          imports.push({ from: "./dep.ts", names: [depImp] });
          constants.push({
            export: false,
            name: privConst,
            runtimeOnly: true,
            value: [depImp],
          });
          functions.push(
            {
              body: [
                "begin",
                ["define", "_v", privConst],
                ["return", [peerFn]],
              ],
              export: isExported,
              name: targetFn,
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            },
            {
              body: ["return", [targetFn]],
              export: false,
              name: peerFn,
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            }
          );
        } else if (usageMode === "const-to-fn-chain") {
          imports.push({ from: "./dep.ts", names: [depImp] });
          constants.push(
            {
              export: true,
              name: "PUBLIC_ROOT",
              runtimeOnly: true,
              value: privConst,
            },
            {
              export: false,
              name: privConst,
              runtimeOnly: true,
              value: [targetFn],
            }
          );
          functions.push(
            {
              body: ["return", [peerFn]],
              export: isExported,
              name: targetFn,
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            },
            {
              body: ["return", [depImp]],
              export: false,
              name: peerFn,
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            }
          );
        } else {
          functions.push({
            body: ["return", 1],
            export: isExported,
            name: targetFn,
            params: [],
            returns: "number",
            runtimeOnly: true,
          });
          if (usageMode === "exported-fn-call") {
            functions.push({
              body: ["return", [targetFn]],
              export: true,
              name: "publicEntry",
              params: [],
              returns: "number",
              runtimeOnly: true,
            });
          } else if (usageMode === "top-level-statement") {
            statements.push([targetFn]);
          } else if (usageMode === "export-names") {
            exportNames.push(`${targetFn} as publicAlias`);
          } else if (usageMode === "theorem-goal") {
            theorems.push({
              goal: ["=", [targetFn], 1],
              name: "target returns 1",
            });
          } else if (usageMode === "class-method") {
            classes.push({
              export: true,
              methods: [
                {
                  body: ["return", [targetFn]],
                  name: "run",
                  params: [],
                  returns: "number",
                },
              ],
              name: "Runner",
            });
          } else if (usageMode === "typeof-type-ref") {
            interfaces.HelperApi = `{ readonly fn: typeof ${targetFn}; }`;
          }
        }

        const spec: LionModuleSpec = {
          ...(classes.length > 0
            ? {
                classes: classes as unknown as NonNullable<
                  LionModuleSpec["classes"]
                >,
              }
            : {}),
          ...(constants.length > 0
            ? {
                constants: constants as unknown as NonNullable<
                  LionModuleSpec["constants"]
                >,
              }
            : {}),
          description: "property test spec for unused private helper functions",
          ...(exportNames.length > 0 ? { exportNames } : {}),
          functions: functions as unknown as LionModuleSpec["functions"],
          ...(imports.length > 0
            ? {
                imports: imports as unknown as NonNullable<
                  LionModuleSpec["imports"]
                >,
              }
            : {}),
          ...(Object.keys(interfaces).length > 0 ? { interfaces } : {}),
          module: "test-unused-private-fns",
          ...(statements.length > 0 ? { statements } : {}),
          target: "packages/metrics/src/tmp-unused-private-fns.ts",
          theorems: theorems as unknown as LionModuleSpec["theorems"],
          tier: "compiled-module",
        };

        const targetExpectedDead =
          !isExported &&
          (usageMode === "unused" ||
            usageMode === "self-recursive-dead" ||
            usageMode === "mutual-cycle-dead");

        const findings = findUnusedSpecSymbols(spec);
        const fnFinding = findings.find(
          (f) => f.kind === "unused-function" && f.symbol === targetFn
        );
        expect(fnFinding !== undefined).toBe(targetExpectedDead);
        if (fnFinding !== undefined) {
          expect(formatUnusedSpecSymbolDiagnostic(fnFinding)).toContain(
            `unused non-exported function "${targetFn}"`
          );
        }

        if (usageMode === "mutual-cycle-dead") {
          const syms = new Set(findings.map((f) => `${f.kind}:${f.symbol}`));
          if (isExported) {
            expect(findings).toEqual([]);
          } else {
            expect(syms.has(`unused-function:${targetFn}`)).toBe(true);
            expect(syms.has(`unused-function:${peerFn}`)).toBe(true);
            expect(syms.has(`unused-const:${privConst}`)).toBe(true);
            expect(syms.has(`unused-import:${depImp}`)).toBe(true);
          }
        } else if (usageMode === "const-to-fn-chain") {
          expect(findings).toEqual([]);
        }

        const extractErrors = validateSpecExpressions(spec);
        expect(extractErrors.some((e) => e.includes(`"${targetFn}"`))).toBe(
          targetExpectedDead
        );

        const root = mkdtempSync(join(tmpdir(), "lion-spec-unused-fns-"));
        try {
          mkdirSync(join(root, "specs/demo"), { recursive: true });
          writeFileSync(
            join(root, `specs/demo/${fnBase}.lion.json`),
            JSON.stringify(spec)
          );
          const records = collectSpecUnusedSymbols(root);
          expect(records.some((r) => r.detail.includes(`"${targetFn}"`))).toBe(
            targetExpectedDead
          );

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: specUnusedSymbolsExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) =>
              v.kind === "spec-unused-symbol" &&
              v.detail.includes(`"${targetFn}"`)
          );
          expect(hit !== undefined).toBe(targetExpectedDead);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("prune or use");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "TLA+ joint liveness fixpoint over private constants and helper functions passes proof/invariant, proof/bmc (with injected-bug counterexample), proof/liveness with weak fairness, and proof/refines",
    {
      totalConsts: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 }))
      ),
      totalFns: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 }))
      ),
    },
    ({ totalConsts, totalFns }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const totalAll = totalConsts + totalFns;
        const program = [
          "begin",
          [
            "define",
            "jointInv",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "liveConsts"]], 0],
                    ["=", ["object/get", "s", ["quote", "liveFns"]], 0],
                    [
                      "=",
                      ["object/get", "s", ["quote", "flaggedConsts"]],
                      totalConsts,
                    ],
                    [
                      "=",
                      ["object/get", "s", ["quote", "flaggedFns"]],
                      totalFns,
                    ],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveConsts"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveConsts"]],
                      totalConsts,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveFns"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveFns"]],
                      totalFns,
                    ],
                    [
                      "=",
                      [
                        "number/add",
                        ["object/get", "s", ["quote", "liveConsts"]],
                        ["object/get", "s", ["quote", "flaggedConsts"]],
                      ],
                      totalConsts,
                    ],
                    [
                      "=",
                      [
                        "number/add",
                        ["object/get", "s", ["quote", "liveFns"]],
                        ["object/get", "s", ["quote", "flaggedFns"]],
                      ],
                      totalFns,
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", ["quote", "liveConsts"]],
                        totalConsts,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveConsts"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "liveConsts"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedConsts"]],
                        [
                          "number/subtract",
                          ["object/get", "s", ["quote", "flaggedConsts"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveFns"]],
                        ["object/get", "s", ["quote", "liveFns"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedFns"]],
                        ["object/get", "s", ["quote", "flaggedFns"]],
                      ],
                    ],
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", ["quote", "liveFns"]],
                        totalFns,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveFns"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "liveFns"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedFns"]],
                        [
                          "number/subtract",
                          ["object/get", "s", ["quote", "flaggedFns"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveConsts"]],
                        ["object/get", "s", ["quote", "liveConsts"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedConsts"]],
                        ["object/get", "s", ["quote", "flaggedConsts"]],
                      ],
                    ],
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveConsts"]],
                        ["object/get", "s", ["quote", "liveConsts"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedConsts"]],
                        ["object/get", "s", ["quote", "flaggedConsts"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveFns"]],
                        ["object/get", "s", ["quote", "liveFns"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedFns"]],
                        ["object/get", "s", ["quote", "flaggedFns"]],
                      ],
                    ],
                  ],
                ],
                vars: {
                  flaggedConsts: "value/integer?",
                  flaggedFns: "value/integer?",
                  liveConsts: "value/integer?",
                  liveFns: "value/integer?",
                },
              },
            ],
          ],
          [
            "define",
            "bmcBug",
            [
              "proof/bmc",
              {
                bound: totalFns + 2,
                init: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", ["quote", "liveFns"]], 0],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "=",
                    ["object/get", "s2", ["quote", "liveFns"]],
                    [
                      "number/add",
                      ["object/get", "s", ["quote", "liveFns"]],
                      1,
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", ["quote", "liveFns"]],
                    totalFns,
                  ],
                ],
                vars: { liveFns: "value/integer?" },
              },
            ],
          ],
          [
            "define",
            "jointStep",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expandConst"]],
                    ["number/lessThan", ["array/at", "s", 0], totalConsts],
                  ],
                  [
                    "array/make",
                    ["number/add", ["array/at", "s", 0], 1],
                    ["array/at", "s", 1],
                    ["number/subtract", ["array/at", "s", 2], 1],
                    ["array/at", "s", 3],
                  ],
                ],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expandFn"]],
                    ["number/lessThan", ["array/at", "s", 1], totalFns],
                  ],
                  [
                    "array/make",
                    ["array/at", "s", 0],
                    ["number/add", ["array/at", "s", 1], 1],
                    ["array/at", "s", 2],
                    ["number/subtract", ["array/at", "s", 3], 1],
                  ],
                ],
                [["=", "act", ["quote", "stutter"]], "s"],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "jointLive",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  ["quote", "stutter"],
                  ["quote", "expandConst"],
                  ["quote", "expandFn"],
                ],
                init: [
                  "array/make",
                  ["array/make", 0, 0, totalConsts, totalFns],
                ],
                p: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["array/at", "s", 0], 0],
                    ["=", ["array/at", "s", 1], 0],
                  ],
                ],
                q: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["array/at", "s", 0], totalConsts],
                    ["=", ["array/at", "s", 1], totalFns],
                  ],
                ],
                step: "jointStep",
                wf: [
                  "array/make",
                  ["quote", "expandConst"],
                  ["quote", "expandFn"],
                ],
              },
            ],
          ],
          [
            "define",
            "absTotalStep",
            [
              "lambda",
              ["a", "act"],
              [
                "cond",
                [["=", "act", ["quote", "stutter"]], "a"],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "tick"]],
                    ["number/lessThan", "a", totalAll],
                  ],
                  ["number/add", "a", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "jointRef",
            [
              "proof/refines",
              {
                abstract: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "tick"],
                  ],
                  init: ["array/make", 0],
                  step: "absTotalStep",
                },
                concrete: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "expandConst"],
                    ["quote", "expandFn"],
                  ],
                  init: [
                    "array/make",
                    ["array/make", 0, 0, totalConsts, totalFns],
                  ],
                  step: "jointStep",
                },
                map: [
                  "lambda",
                  ["s"],
                  ["number/add", ["array/at", "s", 0], ["array/at", "s", 1]],
                ],
              },
            ],
          ],
          {
            bmcBugProved: ["object/get", "bmcBug", ["quote", "proved"]],
            invProved: ["object/get", "jointInv", ["quote", "proved"]],
            invValid: [
              "proof/valid?",
              ["object/get", "jointInv", ["quote", "proof"]],
            ],
            liveProved: ["object/get", "jointLive", ["quote", "proved"]],
            liveValid: ["proof/valid?", "jointLive"],
            refProved: ["object/get", "jointRef", ["quote", "proved"]],
            refValid: ["proof/valid?", "jointRef"],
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
    { arbitrary: { runs: 3 } }
  );
});
