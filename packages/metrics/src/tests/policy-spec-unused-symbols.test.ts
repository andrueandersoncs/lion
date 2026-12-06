/**
 * Property-based and formal TLA+/proof tests for the shared Lion-verified
 * unused-spec-symbol analyzer (`spec-unused-symbols-kernel.ts`,
 * `spec-unused-symbols.ts`), its extractor check in `validateSpecExpressions`,
 * and the modular `spec-unused-symbols` policy extension.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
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
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import {
  findUnusedSpecSymbols,
  formatUnusedSpecSymbolDiagnostic,
} from "../spec-unused-symbols.ts";
import {
  exportLocalBindingName,
  importLocalBindingName,
  shouldFlagUnusedConstant,
  shouldFlagUnusedImport,
} from "../spec-unused-symbols-kernel.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension & extractor check: spec-unused-symbols", () => {
  it.effect.prop(
    "flags unused value/type/default/aliased imports iff unreferenced across function bodies, top-level statements, and exportNames (ignoring reExports)",
    {
      aliasBase: identArb,
      importMode: Arbitrary.schema(
        Schema.Literals([
          "plain",
          "aliased",
          "type",
          "type-aliased",
          "default",
          "inline-type-in-names",
        ])
      ),
      symBase: identArb,
      usageSite: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "function-body",
          "top-level-statement",
          "export-names",
          "reexport-only",
          "wrong-source-name-when-aliased",
        ])
      ),
    },
    ({ aliasBase, importMode, symBase, usageSite }) =>
      Effect.gen(function* () {
        const srcName = `src_${symBase}`;
        const aliasName = `loc_${aliasBase}`;
        const isAliased =
          importMode === "aliased" || importMode === "type-aliased";
        const localName = isAliased ? aliasName : srcName;
        const isTypeMode =
          importMode === "type" ||
          importMode === "type-aliased" ||
          importMode === "inline-type-in-names";

        const importEntry: Record<string, unknown> = { from: "./dep.ts" };
        if (importMode === "plain") {
          importEntry.names = [srcName];
        } else if (importMode === "aliased") {
          importEntry.names = [`${srcName} as ${aliasName}`];
        } else if (importMode === "type") {
          importEntry.typeNames = [srcName];
        } else if (importMode === "type-aliased") {
          importEntry.typeNames = [`${srcName} as ${aliasName}`];
        } else if (importMode === "default") {
          importEntry.defaultName = srcName;
        } else {
          importEntry.names = [`type ${srcName}`];
        }

        const effectiveSite =
          usageSite === "wrong-source-name-when-aliased" && !isAliased
            ? "unused"
            : usageSite;

        const functions: Record<string, unknown>[] = [];
        const statements: unknown[] = [];
        const exportNames: string[] = [];
        const reExports: Record<string, unknown>[] = [];
        const interfaces: Record<string, string> = {};

        if (effectiveSite === "function-body") {
          if (isTypeMode) {
            interfaces.DemoIface = `{ readonly item: ${localName}; }`;
          } else {
            functions.push({
              body: ["return", [localName]],
              export: true,
              name: "useSym",
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            });
          }
        } else if (effectiveSite === "top-level-statement") {
          if (isTypeMode) {
            statements.push(["define", "v", ["as", 0, localName]]);
          } else {
            statements.push([localName]);
          }
        } else if (effectiveSite === "export-names") {
          exportNames.push(`${localName} as exportedPublic`);
        } else if (effectiveSite === "reexport-only") {
          reExports.push(
            isTypeMode
              ? { from: "./dep.ts", typeNames: [srcName] }
              : { from: "./dep.ts", names: [srcName] }
          );
        } else if (effectiveSite === "wrong-source-name-when-aliased") {
          // Referencing the original source name instead of the local alias must still flag the alias as unused.
          if (isTypeMode) {
            interfaces.WrongIface = `{ readonly item: ${srcName}; }`;
          } else {
            statements.push([srcName]);
          }
        }

        const spec: LionModuleSpec = {
          description: "property test spec for unused imports",
          ...(exportNames.length > 0 ? { exportNames } : {}),
          functions: functions as unknown as LionModuleSpec["functions"],
          imports: [
            importEntry as unknown as NonNullable<
              LionModuleSpec["imports"]
            >[number],
          ],
          ...(Object.keys(interfaces).length > 0 ? { interfaces } : {}),
          module: "test-unused-imports",
          ...(reExports.length > 0
            ? {
                reExports: reExports as unknown as NonNullable<
                  LionModuleSpec["reExports"]
                >,
              }
            : {}),
          ...(statements.length > 0 ? { statements } : {}),
          target: "packages/metrics/src/tmp-unused-imports.ts",
          theorems: [],
          tier: "compiled-module",
        };

        const expectedUnused =
          effectiveSite === "unused" ||
          effectiveSite === "reexport-only" ||
          effectiveSite === "wrong-source-name-when-aliased";

        const findings = findUnusedSpecSymbols(spec);
        expect(findings.length > 0).toBe(expectedUnused);
        if (expectedUnused) {
          const first = findings[0];
          expect(first).toBeDefined();
          if (first !== undefined) {
            expect(first.symbol).toBe(localName);
            expect(first.kind).toBe(
              isTypeMode ? "unused-type-import" : "unused-import"
            );
            expect(formatUnusedSpecSymbolDiagnostic(first)).toContain(
              localName
            );
          }
        }

        // Extractor pre-emit check rejects iff unused.
        const extractErrors = validateSpecExpressions(spec);
        expect(extractErrors.some((e) => e.includes(`"${localName}"`))).toBe(
          expectedUnused
        );

        // Modular policy invariant + Lion Datalog proof check.
        const root = mkdtempSync(join(tmpdir(), "lion-spec-unused-symbols-"));
        try {
          mkdirSync(join(root, "specs/demo"), { recursive: true });
          writeFileSync(
            join(root, `specs/demo/${symBase}.lion.json`),
            JSON.stringify(spec)
          );
          const records = collectSpecUnusedSymbols(root);
          expect(records.length > 0).toBe(expectedUnused);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: specUnusedSymbolsExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) => v.kind === "spec-unused-symbol"
          );
          expect(hit !== undefined).toBe(expectedUnused);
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

  it.prop(
    "flags non-exported constants via liveness fixpoint, honors _-prefixed side-effect bindings, and recognizes compiler-implicit Effect and ownGet",
    {
      constBase: identArb,
      helperBase: identArb,
      isExported: Schema.Boolean,
      underscorePrefix: Schema.Boolean,
      usedMode: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "function-body",
          "top-level-statement",
          "chained-live",
          "chained-dead",
          "self-only",
        ])
      ),
    },
    ({ constBase, helperBase, isExported, underscorePrefix, usedMode }) => {
      const targetName = underscorePrefix
        ? `_side_${constBase}`
        : `CONST_${constBase}`;
      const bridgeName = `BRIDGE_${helperBase}`;
      const isRootConst = isExported || underscorePrefix;

      const constants: Record<string, unknown>[] = [
        {
          export: isExported,
          name: targetName,
          runtimeOnly: true,
          value: usedMode === "self-only" ? targetName : 42,
        },
      ];
      const functions: Record<string, unknown>[] = [];
      const statements: unknown[] = [];

      if (usedMode === "function-body") {
        functions.push({
          body: ["return", targetName],
          export: true,
          name: "readConst",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      } else if (usedMode === "top-level-statement") {
        statements.push(["console.log", targetName]);
      } else if (usedMode === "chained-live") {
        constants.push({
          export: false,
          name: bridgeName,
          runtimeOnly: true,
          value: targetName,
        });
        functions.push({
          body: ["return", bridgeName],
          export: true,
          name: "readBridge",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      } else if (usedMode === "chained-dead") {
        constants.push({
          export: false,
          name: bridgeName,
          runtimeOnly: true,
          value: targetName,
        });
      }

      const spec: LionModuleSpec = {
        constants: constants as unknown as NonNullable<
          LionModuleSpec["constants"]
        >,
        description: "property test spec for unused non-exported constants",
        functions: functions as unknown as LionModuleSpec["functions"],
        module: "test-unused-consts",
        ...(statements.length > 0 ? { statements } : {}),
        target: "packages/metrics/src/tmp-unused-consts.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const findings = findUnusedSpecSymbols(spec);
      const flaggedNames = new Set(findings.map((f) => f.symbol));

      const targetExpectedDead =
        !isRootConst &&
        (usedMode === "unused" ||
          usedMode === "chained-dead" ||
          usedMode === "self-only");
      expect(flaggedNames.has(targetName)).toBe(targetExpectedDead);
      if (usedMode === "chained-dead") {
        expect(flaggedNames.has(bridgeName)).toBe(true);
      } else if (usedMode === "chained-live") {
        expect(flaggedNames.has(bridgeName)).toBe(false);
      }

      // Compiler-implicit Effect (from effect/*) and ownGet (from dynamicTypes + 3-arg object/get).
      const implicitSpec: LionModuleSpec = {
        description: "implicit compiler helpers test",
        dynamicTypes: true,
        functions: [
          {
            body: [
              "effect/gen",
              ["return", ["object/get", "obj", ["quote", "k"], 0]],
            ],
            export: true,
            name: "readField",
            params: [["obj", "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        imports: [
          { from: "effect", names: ["Effect"] },
          { from: "@/logic/terms", names: ["ownGet"] },
        ],
        module: "test-implicit-helpers",
        target: "packages/metrics/src/tmp-implicit-helpers.ts",
        theorems: [],
        tier: "compiled-module",
      };
      expect(findUnusedSpecSymbols(implicitSpec)).toEqual([]);

      // Without dynamicTypes, ownGet is NOT implicitly emitted and must be flagged.
      const nonDynSpec: LionModuleSpec = {
        ...implicitSpec,
        dynamicTypes: false,
      };
      expect(findUnusedSpecSymbols(nonDynSpec).map((f) => f.symbol)).toEqual([
        "ownGet",
      ]);

      // Generic type arguments on map/new, set/new, weakmap/new, map/from, set/from count as type references.
      const genericCollectionSpec: LionModuleSpec = {
        description: "generic collection type arg references",
        functions: [
          {
            body: ["return", ["map/new", `string, ${bridgeName}`]],
            export: true,
            name: "makeMap",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        imports: [{ from: "./types.ts", typeNames: [bridgeName] }],
        module: "test-generic-collection-types",
        target: "packages/metrics/src/tmp-generic-collection-types.ts",
        theorems: [],
        tier: "compiled-module",
      };
      expect(findUnusedSpecSymbols(genericCollectionSpec)).toEqual([]);

      // Verified kernel helpers match exact algebraic specifications.
      expect(importLocalBindingName(`type ${constBase} as ${helperBase}`)).toBe(
        helperBase
      );
      expect(exportLocalBindingName(`${constBase} as ${helperBase}`)).toBe(
        constBase
      );
      expect(shouldFlagUnusedImport(constBase, false)).toBe(true);
      expect(shouldFlagUnusedImport(constBase, true)).toBe(false);
      expect(shouldFlagUnusedConstant(`_${constBase}`, false, false)).toBe(
        false
      );
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "TLA+ behavioral model of liveness fixpoint passes proof/invariant, proof/bmc (with injected-bug counterexample), and proof/liveness with weak fairness",
    {
      total: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }))
      ),
    },
    ({ total }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const program = [
          "begin",
          // 1. Safety invariant: live monotonically grows within [1, total] and live + flagged = total.
          [
            "define",
            "invCert",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "live"]], 1],
                    ["=", ["object/get", "s", ["quote", "flagged"]], total - 1],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "live"]],
                      1,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "live"]],
                      total,
                    ],
                    [
                      "=",
                      [
                        "number/add",
                        ["object/get", "s", ["quote", "live"]],
                        ["object/get", "s", ["quote", "flagged"]],
                      ],
                      total,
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
                        ["object/get", "s", ["quote", "live"]],
                        total,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "live"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "live"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flagged"]],
                        [
                          "number/subtract",
                          ["object/get", "s", ["quote", "flagged"]],
                          1,
                        ],
                      ],
                    ],
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", ["quote", "live"]],
                        ["object/get", "s", ["quote", "live"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flagged"]],
                        ["object/get", "s", ["quote", "flagged"]],
                      ],
                    ],
                  ],
                ],
                vars: { flagged: "value/integer?", live: "value/integer?" },
              },
            ],
          ],
          // 2. Bounded model check: sound model passes, injected-bug model (drops a root -> live=0) produces counterexample.
          [
            "define",
            "bmcSafe",
            [
              "proof/bmc",
              {
                bound: total + 1,
                init: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", ["quote", "live"]], 1],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "number/lessThan",
                      ["object/get", "s", ["quote", "live"]],
                      total,
                    ],
                    [
                      "=",
                      ["object/get", "s2", ["quote", "live"]],
                      ["number/add", ["object/get", "s", ["quote", "live"]], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "live"]],
                      1,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "live"]],
                      total,
                    ],
                  ],
                ],
                vars: { live: "value/integer?" },
              },
            ],
          ],
          [
            "define",
            "bmcBug",
            [
              "proof/bmc",
              {
                bound: 3,
                init: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", ["quote", "live"]], 1],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "=",
                    ["object/get", "s2", ["quote", "live"]],
                    [
                      "number/subtract",
                      ["object/get", "s", ["quote", "live"]],
                      1,
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", ["quote", "live"]],
                    1,
                  ],
                ],
                vars: { live: "value/integer?" },
              },
            ],
          ],
          // 3. Liveness under weak fairness: expand step eventually reaches fixpoint live === total.
          [
            "define",
            "stepFn",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expand"]],
                    ["number/lessThan", ["array/at", "s", 0], total],
                  ],
                  [
                    "array/make",
                    ["number/add", ["array/at", "s", 0], 1],
                    ["number/subtract", ["array/at", "s", 1], 1],
                  ],
                ],
                [["=", "act", ["quote", "stutter"]], "s"],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "liveWithWf",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  ["quote", "stutter"],
                  ["quote", "expand"],
                ],
                init: ["array/make", ["array/make", 1, total - 1]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 1]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 0], total]],
                step: "stepFn",
                wf: ["array/make", ["quote", "expand"]],
              },
            ],
          ],
          // 4. Refinement: concrete [live, flagged] fixpoint state refines abstract live counter.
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
                  [
                    "and",
                    ["=", "act", ["quote", "tick"]],
                    ["number/lessThan", "a", total],
                  ],
                  ["number/add", "a", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "refCert",
            [
              "proof/refines",
              {
                abstract: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "tick"],
                  ],
                  init: ["array/make", 1],
                  step: "absStep",
                },
                concrete: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "expand"],
                  ],
                  init: ["array/make", ["array/make", 1, total - 1]],
                  step: "stepFn",
                },
                map: ["lambda", ["s"], ["array/at", "s", 0]],
              },
            ],
          ],
          {
            bmcBugProved: ["object/get", "bmcBug", ["quote", "proved"]],
            bmcSafeProved: ["object/get", "bmcSafe", ["quote", "proved"]],
            invProved: ["object/get", "invCert", ["quote", "proved"]],
            invValid: [
              "proof/valid?",
              ["object/get", "invCert", ["quote", "proof"]],
            ],
            liveProved: ["object/get", "liveWithWf", ["quote", "proved"]],
            liveValid: ["proof/valid?", "liveWithWf"],
            refProved: ["object/get", "refCert", ["quote", "proved"]],
            refValid: ["proof/valid?", "refCert"],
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
        expect(out.bmcSafeProved).toBe(true);
        expect(out.bmcBugProved).toBe(false);
        expect(out.liveProved).toBe(true);
        expect(out.liveValid).toBe(true);
        expect(out.refProved).toBe(true);
        expect(out.refValid).toBe(true);
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "delegates spec discovery to listSpecFilesRecursive (sorted POSIX order, skips dotfiles/dotdirs, tolerates invalid JSON and missing specs/)",
    {
      dirA: identArb,
      dirB: identArb,
      sym: identArb,
    },
    ({ dirA, dirB, sym }) => {
      const emptyRoot = mkdtempSync(join(tmpdir(), "lion-spec-empty-"));
      try {
        expect(collectSpecUnusedSymbols(emptyRoot)).toEqual([]);
      } finally {
        rmSync(emptyRoot, { force: true, recursive: true });
      }

      const root = mkdtempSync(join(tmpdir(), "lion-spec-walk-symbols-"));
      try {
        const makeDirtySpec = (name: string) =>
          JSON.stringify({
            description: "Synthetic unused import spec",
            functions: [
              {
                body: 0,
                export: true,
                name: "entry",
                params: [],
                returns: "number",
              },
            ],
            imports: [{ from: "./dep.ts", names: [`dead_${name}`] }],
            module: `mod_${name}`,
            target: `packages/metrics/src/${name}.ts`,
            theorems: [],
          });

        const firstDir = `a_${dirA}`;
        const secondDir = `z_${dirB}`;
        mkdirSync(join(root, "specs", secondDir), { recursive: true });
        mkdirSync(join(root, "specs", firstDir), { recursive: true });
        mkdirSync(join(root, "specs", ".hidden"), { recursive: true });

        writeFileSync(
          join(root, "specs", secondDir, `z_${sym}.lion.json`),
          makeDirtySpec(`z_${sym}`)
        );
        writeFileSync(
          join(root, "specs", firstDir, `a_${sym}.lion.json`),
          makeDirtySpec(`a_${sym}`)
        );
        writeFileSync(
          join(root, "specs", ".hidden", `${sym}.lion.json`),
          makeDirtySpec(`hidden_${sym}`)
        );
        writeFileSync(
          join(root, "specs", `.dot_${sym}.lion.json`),
          makeDirtySpec(`dot_${sym}`)
        );
        writeFileSync(
          join(root, "specs", firstDir, "broken.lion.json"),
          "{not valid json"
        );
        writeFileSync(
          join(root, "specs", firstDir, "notes.json"),
          makeDirtySpec("ignored_non_spec")
        );

        const discovered = listSpecFilesRecursive(root).map((abs) =>
          relative(root, abs).replaceAll("\\", "/")
        );
        const expectedRefs = discovered.filter(
          (rel) => !rel.endsWith("broken.lion.json")
        );
        const records = collectSpecUnusedSymbols(root);
        expect(records.map((r) => r.specRef)).toEqual(expectedRefs);
        expect(records.some((r) => r.specRef.includes("/."))).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "skips destr parameter tuples in collectParamListRefs across functions, class methods, and lambdas while preserving regular param type and default refs",
    {
      a: identArb,
      b: identArb,
      destrStyle: Arbitrary.schema(
        Schema.Literals(["array", "object", "two-elem"])
      ),
      site: Arbitrary.schema(
        Schema.Literals([
          "function",
          "method",
          "lambda",
          "ts/async-lambda",
          "ts/fn",
          "ts/gen",
        ])
      ),
    },
    ({ a, b, destrStyle, site }) => {
      const deadType = `DeadType_${a}`;
      const deadImport = `deadImp_${b}`;
      const deadConst = `DEAD_CONST_${a}`;
      const deadFn = `deadFn_${b}`;
      const liveType = `LiveType_${a}`;
      const liveDefault = `liveDefault_${b}`;

      let destrParam: readonly unknown[];
      if (destrStyle === "two-elem") {
        destrParam = ["destr", `{ ${deadType}, ${deadImport} }`];
      } else if (destrStyle === "array") {
        destrParam = [
          "destr",
          `[${deadType}, ${deadImport}]`,
          [deadConst, deadFn],
        ];
      } else {
        destrParam = [
          "destr",
          `{ ${deadType}, ${deadImport} }`,
          [deadConst, deadFn],
        ];
      }

      const regularParam = ["regularArg", liveType, [liveDefault]];
      const paramList = [destrParam, regularParam];

      const functions: Record<string, unknown>[] = [
        {
          body: ["return", 1],
          export: false,
          name: deadFn,
          params: [],
          returns: "number",
          runtimeOnly: true,
        },
        {
          body: ["return", 2],
          export: false,
          name: liveDefault,
          params: [],
          returns: "number",
          runtimeOnly: true,
        },
      ];
      const classes: Record<string, unknown>[] = [];

      if (site === "function") {
        functions.push({
          body: ["return", "regularArg"],
          export: true,
          name: "entryFn",
          params: paramList,
          returns: "unknown",
          runtimeOnly: true,
        });
      } else if (site === "method") {
        classes.push({
          export: true,
          methods: [
            {
              body: ["return", "regularArg"],
              name: "run",
              params: paramList,
              returns: "unknown",
            },
          ],
          name: "EntryClass",
        });
      } else {
        functions.push({
          body: ["return", [site, paramList, ["return", "regularArg"]]],
          export: true,
          name: "makeCallable",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      }

      const spec: LionModuleSpec = {
        ...(classes.length > 0
          ? {
              classes: classes as unknown as NonNullable<
                LionModuleSpec["classes"]
              >,
            }
          : {}),
        constants: [
          {
            export: false,
            name: deadConst,
            runtimeOnly: true,
            value: 0,
          },
        ],
        description:
          "property test spec for destr param tuples in unused symbol analysis",
        functions: functions as unknown as LionModuleSpec["functions"],
        imports: [
          {
            from: "./dep.ts",
            names: [deadImport],
            typeNames: [deadType, liveType],
          },
        ],
        module: "test-destr-param-unused-symbols",
        target: "packages/metrics/src/tmp-destr-param-unused-symbols.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const findings = findUnusedSpecSymbols(spec);
      const flagged = new Set(findings.map((f) => f.symbol));

      // Symbols appearing only in destr pattern (entry[1]) or binding list (entry[2]) must still be flagged as unused.
      expect(flagged.has(deadType)).toBe(true);
      expect(flagged.has(deadImport)).toBe(true);
      expect(flagged.has(deadConst)).toBe(true);
      expect(flagged.has(deadFn)).toBe(true);

      // Regular non-destr parameter type annotation (entry[1]) and default expression (entry[2]) remain live.
      expect(flagged.has(liveType)).toBe(false);
      expect(flagged.has(liveDefault)).toBe(false);

      // Extractor validation reports the same unused-symbol findings for destr-only names.
      const extractErrors = validateSpecExpressions(spec);
      expect(extractErrors.some((e) => e.includes(`"${deadType}"`))).toBe(true);
      expect(extractErrors.some((e) => e.includes(`"${deadImport}"`))).toBe(
        true
      );
      expect(extractErrors.some((e) => e.includes(`"${deadConst}"`))).toBe(
        true
      );
      expect(extractErrors.some((e) => e.includes(`"${deadFn}"`))).toBe(true);
      expect(extractErrors.some((e) => e.includes(`"${liveType}"`))).toBe(
        false
      );
      expect(extractErrors.some((e) => e.includes(`"${liveDefault}"`))).toBe(
        false
      );
    },
    { arbitrary: { runs: 24 } }
  );
});
