/**
 * Property-based tests and TLA+ behavioral verification for the modular
 * `spec-unused-imports-constants` policy extension
 * (`packages/metrics/src/policy/spec-unused-imports-constants.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectUnusedSpecImportsAndConstants,
  findUnusedSpecImportsAndConstants,
  parseImportLocalName,
  shouldAddImplicitOwnGet,
  shouldFlagUnusedImportBinding,
  shouldFlagUnusedPrivateConstant,
  specUnusedImportsConstantsExtension,
} from "../policy/spec-unused-imports-constants.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension: spec-unused-imports-constants", () => {
  it.effect.prop(
    "flags spec-unused-import iff a declared import binding is unreferenced across values, types, and exportNames",
    {
      importKind: Arbitrary.schema(
        Schema.Literals(["default", "value", "aliased", "type", "side-effect"])
      ),
      sym: identArb,
      useMode: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "fn-body",
          "type-ann",
          "export-names",
          "quoted-only",
          "prop-only",
        ])
      ),
    },
    ({ importKind, sym, useMode }) =>
      Effect.gen(function* () {
        const localSym = `sym_${sym}`;
        const importEntryByKind: Record<
          typeof importKind,
          Record<string, unknown>
        > = {
          aliased: { from: "./dep.ts", names: [`orig_${sym} as ${localSym}`] },
          default: { defaultName: localSym, from: "./dep.ts" },
          "side-effect": { from: "./side-effect.css" },
          type: { from: "./dep.ts", typeNames: [localSym] },
          value: { from: "./dep.ts", names: [localSym] },
        };
        const importEntry = importEntryByKind[importKind];

        const fnBodyByUseMode: Record<typeof useMode, unknown> = {
          "export-names": 42,
          "fn-body": localSym,
          "prop-only": [".", "inputObj", localSym],
          "quoted-only": ["quote", localSym],
          "type-ann": 42,
          unused: 42,
        };
        const fnBody = fnBodyByUseMode[useMode];
        const returns = useMode === "type-ann" ? localSym : "unknown";
        const spec: Record<string, unknown> = {
          description: "Synthetic test spec",
          functions: [
            {
              body: fnBody,
              export: true,
              name: "entry",
              params: [["inputObj", "Record<string, unknown>"]],
              returns,
            },
          ],
          imports: [importEntry],
          module: "test-mod",
          target: "packages/metrics/src/test-mod.ts",
          theorems: [],
          ...(useMode === "export-names" ? { exportNames: [localSym] } : {}),
        };

        const isReferenced =
          useMode === "fn-body" ||
          useMode === "type-ann" ||
          useMode === "export-names";
        const expectedFlag = shouldFlagUnusedImportBinding(
          importKind !== "side-effect",
          isReferenced
        );

        const findings = findUnusedSpecImportsAndConstants(spec);
        expect(findings.some((f) => f.kind === "import")).toBe(expectedFlag);
        if (importKind === "aliased") {
          expect(parseImportLocalName(`orig_${sym} as ${localSym}`)).toBe(
            localSym
          );
          expect(parseImportLocalName(`type orig_${sym} as ${localSym}`)).toBe(
            localSym
          );
        }

        const root = mkdtempSync(join(tmpdir(), "lion-spec-unused-imp-"));
        try {
          mkdirSync(join(root, "specs/metrics"), { recursive: true });
          writeFileSync(
            join(root, `specs/metrics/${sym}.lion.json`),
            JSON.stringify(spec)
          );
          const records = collectUnusedSpecImportsAndConstants(root);
          expect(records.some((r) => r.kind === "import")).toBe(expectedFlag);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: specUnusedImportsConstantsExtension.collectAtoms(
              root,
              []
            ),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) => v.kind === "spec-unused-import"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("unused import");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 14 } }
  );

  it.effect.prop(
    "flags spec-unused-private-constant iff export is false, not in exportNames, not underscore-prefixed, and unreferenced elsewhere",
    {
      exportMode: Arbitrary.schema(
        Schema.Literals(["false", "true", "omitted"])
      ),
      inExportNames: Schema.Boolean,
      refMode: Arbitrary.schema(
        Schema.Literals([
          "none",
          "self-only",
          "other-const",
          "fn-body",
          "quoted-only",
          "kv-key-only",
        ])
      ),
      sym: identArb,
      underscorePrefix: Schema.Boolean,
    },
    ({ exportMode, inExportNames, refMode, sym, underscorePrefix }) =>
      Effect.gen(function* () {
        const constName = underscorePrefix ? `_const_${sym}` : `CONST_${sym}`;
        const exportFieldByMode: Record<
          typeof exportMode,
          Record<string, unknown>
        > = {
          false: { export: false },
          omitted: {},
          true: { export: true },
        };
        const constDecl: Record<string, unknown> = {
          name: constName,
          value: refMode === "self-only" ? ["array/make", constName] : 1,
          ...exportFieldByMode[exportMode],
        };
        const constants: Record<string, unknown>[] = [constDecl];
        if (refMode === "other-const") {
          constants.push({
            export: true,
            name: "OTHER_EXPORTED",
            value: constName,
          });
        }
        const fnBodyByRefMode: Record<typeof refMode, unknown> = {
          "fn-body": constName,
          "kv-key-only": ["object/spread", ["kv", constName, 7]],
          none: 0,
          "other-const": 0,
          "quoted-only": ["quote", constName],
          "self-only": 0,
        };
        const fnBody = fnBodyByRefMode[refMode];

        const spec: Record<string, unknown> = {
          constants,
          description: "Synthetic private constant spec",
          functions: [
            {
              body: fnBody,
              export: true,
              name: "entry",
              params: [],
              returns: "unknown",
            },
          ],
          module: "test-const-mod",
          target: "packages/metrics/src/test-const-mod.ts",
          theorems: [],
          ...(inExportNames
            ? { exportNames: [`${constName} as exported_${sym}`] }
            : {}),
        };

        const isReferencedElsewhere =
          refMode === "other-const" || refMode === "fn-body";
        const expectedFlag = shouldFlagUnusedPrivateConstant(
          exportMode === "false",
          inExportNames,
          underscorePrefix,
          isReferencedElsewhere
        );

        const findings = findUnusedSpecImportsAndConstants(spec);
        expect(findings.some((f) => f.kind === "private-constant")).toBe(
          expectedFlag
        );

        const root = mkdtempSync(join(tmpdir(), "lion-spec-unused-const-"));
        try {
          mkdirSync(join(root, "specs/metrics"), { recursive: true });
          writeFileSync(
            join(root, `specs/metrics/c_${sym}.lion.json`),
            JSON.stringify(spec)
          );
          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: specUnusedImportsConstantsExtension.collectAtoms(
              root,
              []
            ),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) => v.kind === "spec-unused-private-constant"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("unused private constant");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 14 } }
  );

  it.prop(
    "recognizes compiler-synthesized Effect and dynamicTypes ownGet import uses without false positives",
    {
      dynamicTypes: Schema.Boolean,
      hasFallbackArg: Schema.Boolean,
      usesEffectForm: Schema.Boolean,
    },
    ({ dynamicTypes, hasFallbackArg, usesEffectForm }) => {
      const objGetExpr = hasFallbackArg
        ? ["object/get", "rec", ["quote", "k"], ["null"]]
        : ["object/get", "rec", ["quote", "k"]];
      const fnBody = usesEffectForm
        ? ["effect/succeed", objGetExpr]
        : objGetExpr;
      const spec = {
        description: "Compiler intrinsic test spec",
        dynamicTypes,
        functions: [
          {
            body: fnBody,
            export: true,
            name: "readKey",
            params: [["rec", "unknown"]],
            returns: "unknown",
          },
        ],
        imports: [
          { from: "effect", names: ["Effect"] },
          { from: "@/logic/terms", names: ["ownGet"] },
        ],
        module: "test-intrinsic",
        target: "packages/core/src/test-intrinsic.ts",
        theorems: [],
      };
      const findings = findUnusedSpecImportsAndConstants(spec);
      const effectFlagged = findings.some((f) => f.name === "Effect");
      const ownGetFlagged = findings.some((f) => f.name === "ownGet");
      expect(effectFlagged).toBe(!usesEffectForm);
      expect(ownGetFlagged).toBe(
        !shouldAddImplicitOwnGet(dynamicTypes, hasFallbackArg ? 4 : 3)
      );
    }
  );

  it.effect(
    "verifies TLA+ safety (proof/invariant), injected-bug counterexample (proof/bmc), and convergence liveness (proof/liveness with wf)",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const tlaProgram = [
          "begin",
          [
            "define",
            "audit_gate_safety",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "deadImports"], 2],
                    ["=", ["object/get", "s", "deadConsts"], 1],
                    ["=", ["object/get", "s", "gatePassed"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "deadImports"],
                      0,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "deadConsts"],
                      0,
                    ],
                    [
                      "or",
                      ["=", ["object/get", "s", "gatePassed"], 0],
                      [
                        "and",
                        ["=", ["object/get", "s", "deadImports"], 0],
                        ["=", ["object/get", "s", "deadConsts"], 0],
                      ],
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
                        "number/greaterThan",
                        ["object/get", "s", "deadImports"],
                        0,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "deadImports"],
                        [
                          "number/subtract",
                          ["object/get", "s", "deadImports"],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "deadConsts"],
                        ["object/get", "s", "deadConsts"],
                      ],
                      ["=", ["object/get", "s2", "gatePassed"], 0],
                    ],
                    [
                      "and",
                      [
                        "number/greaterThan",
                        ["object/get", "s", "deadConsts"],
                        0,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "deadImports"],
                        ["object/get", "s", "deadImports"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "deadConsts"],
                        [
                          "number/subtract",
                          ["object/get", "s", "deadConsts"],
                          1,
                        ],
                      ],
                      ["=", ["object/get", "s2", "gatePassed"], 0],
                    ],
                    [
                      "and",
                      ["=", ["object/get", "s", "deadImports"], 0],
                      ["=", ["object/get", "s", "deadConsts"], 0],
                      ["=", ["object/get", "s2", "deadImports"], 0],
                      ["=", ["object/get", "s2", "deadConsts"], 0],
                      ["=", ["object/get", "s2", "gatePassed"], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "or",
                    ["=", ["object/get", "s", "gatePassed"], 0],
                    [
                      "and",
                      ["=", ["object/get", "s", "deadImports"], 0],
                      ["=", ["object/get", "s", "deadConsts"], 0],
                    ],
                  ],
                ],
                vars: {
                  deadConsts: "value/integer?",
                  deadImports: "value/integer?",
                  gatePassed: "value/integer?",
                },
              },
            ],
          ],
          [
            "define",
            "skip_private_const_bug_bmc",
            [
              "proof/bmc",
              {
                depth: 3,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "deadImports"], 0],
                    ["=", ["object/get", "s", "deadConsts"], 1],
                    ["=", ["object/get", "s", "gatePassed"], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s", "deadImports"], 0],
                    ["=", ["object/get", "s2", "deadImports"], 0],
                    [
                      "=",
                      ["object/get", "s2", "deadConsts"],
                      ["object/get", "s", "deadConsts"],
                    ],
                    ["=", ["object/get", "s2", "gatePassed"], 1],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "or",
                    ["=", ["object/get", "s", "gatePassed"], 0],
                    ["=", ["object/get", "s", "deadConsts"], 0],
                  ],
                ],
                vars: {
                  deadConsts: "value/integer?",
                  deadImports: "value/integer?",
                  gatePassed: "value/integer?",
                },
              },
            ],
          ],
          [
            "define",
            "cleanup_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "s"],
                [
                  ["and", ["=", "s", "dirty"], ["=", "act", "prune_dead"]],
                  "extracted",
                ],
                [
                  ["and", ["=", "s", "extracted"], ["=", "act", "run_policy"]],
                  "clean",
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "cleanup_liveness",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "prune_dead", "run_policy"],
                init: ["array/make", "dirty"],
                p: "dirty",
                q: "clean",
                step: "cleanup_step",
                wf: ["array/make", "prune_dead", "run_policy"],
              },
            ],
          ],
          {
            bmcProved: ["object/get", "skip_private_const_bug_bmc", "proved"],
            invProved: ["object/get", "audit_gate_safety", "proved"],
            invValid: ["proof/valid?", "audit_gate_safety"],
            livenessHolds: ["object/get", "cleanup_liveness", "holds"],
            livenessValid: ["proof/valid?", "cleanup_liveness"],
          },
        ];

        const res = (yield* lion.run(tlaProgram, { ...lion.stdlib })) as {
          readonly bmcProved: boolean;
          readonly invProved: boolean;
          readonly invValid: boolean;
          readonly livenessHolds: boolean;
          readonly livenessValid: boolean;
        };
        expect(res.invProved).toBe(true);
        expect(res.invValid).toBe(true);
        expect(res.bmcProved).toBe(false);
        expect(res.livenessHolds).toBe(true);
        expect(res.livenessValid).toBe(true);
      })
  );

  it.prop(
    "delegates spec discovery to listSpecFilesRecursive (sorted POSIX order across sibling dirs, skips dotfiles/dotdirs, tolerates invalid JSON and missing specs/)",
    {
      dirA: identArb,
      dirB: identArb,
      sym: identArb,
    },
    ({ dirA, dirB, sym }) => {
      const emptyRoot = mkdtempSync(join(tmpdir(), "lion-spec-imp-empty-"));
      try {
        expect(collectUnusedSpecImportsAndConstants(emptyRoot)).toEqual([]);
      } finally {
        rmSync(emptyRoot, { force: true, recursive: true });
      }

      const root = mkdtempSync(join(tmpdir(), "lion-spec-walk-imp-"));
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
        const records = collectUnusedSpecImportsAndConstants(root);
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
      dynamicTypes: Schema.Boolean,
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
    ({ a, b, destrStyle, dynamicTypes, site }) => {
      const deadType = `DeadType_${a}`;
      const deadImport = `deadImp_${b}`;
      const deadBindingImport = `deadBindImp_${b}`;
      const deadConst = `DEAD_CONST_${a}`;
      const liveType = `LiveType_${a}`;
      const liveConst = `LIVE_CONST_${b}`;

      let destrParam: readonly unknown[];
      if (destrStyle === "two-elem") {
        destrParam = ["destr", `{ ${deadType}, ${deadImport} }`];
      } else if (destrStyle === "array") {
        destrParam = [
          "destr",
          `[${deadType}, ${deadImport}]`,
          [deadConst, deadBindingImport],
        ];
      } else {
        destrParam = [
          "destr",
          `{ ${deadType}, ${deadImport} }`,
          [deadConst, deadBindingImport],
        ];
      }

      const regularParam = ["regularArg", liveType, liveConst];
      const paramList = [destrParam, regularParam];

      const functions: Record<string, unknown>[] = [];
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

      const spec: Record<string, unknown> = {
        ...(classes.length > 0 ? { classes } : {}),
        constants: [
          {
            export: false,
            name: deadConst,
            runtimeOnly: true,
            value: 0,
          },
          {
            export: false,
            name: liveConst,
            runtimeOnly: true,
            value: 1,
          },
        ],
        description:
          "property test spec for destr param tuples in unused imports/constants analysis",
        dynamicTypes,
        functions,
        imports: [
          {
            from: "./dep.ts",
            names: [deadImport, deadBindingImport],
            typeNames: [deadType, liveType],
          },
        ],
        module: "test-destr-param-unused-imports-constants",
        target:
          "packages/metrics/src/tmp-destr-param-unused-imports-constants.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const findings = findUnusedSpecImportsAndConstants(spec);
      const flaggedImports = new Set(
        findings.filter((f) => f.kind === "import").map((f) => f.name)
      );
      const flaggedConsts = new Set(
        findings.filter((f) => f.kind === "private-constant").map((f) => f.name)
      );

      // Symbols appearing only in destr pattern (p[1]) or binding list (p[2]) must still be flagged as unused.
      expect(flaggedImports.has(deadType)).toBe(true);
      expect(flaggedImports.has(deadImport)).toBe(true);
      expect(flaggedImports.has(deadBindingImport)).toBe(true);
      expect(flaggedConsts.has(deadConst)).toBe(true);

      // Regular non-destr parameter type annotation (p[1]) and default expression (p[2]) remain live.
      expect(flaggedImports.has(liveType)).toBe(false);
      expect(flaggedConsts.has(liveConst)).toBe(false);
    },
    { arbitrary: { runs: 24 } }
  );

  it.prop(
    "skips property-name slot (node[2]) for set-prop! in collectFromExpr while preserving receiver (node[1]) and value (node[3]) refs in parity with findUnusedSpecSymbols",
    {
      a: identArb,
      b: identArb,
      c: identArb,
      dynamicTypes: Schema.Boolean,
      importKind: Arbitrary.schema(
        Schema.Literals(["default", "value", "aliased", "type"])
      ),
      nestedTarget: Schema.Boolean,
      site: Arbitrary.schema(
        Schema.Literals(["function", "method", "statement", "lambda"])
      ),
    },
    ({ a, b, c, dynamicTypes, importKind, nestedTarget, site }) => {
      const deadPropImport = `deadPropImp_${a}`;
      const deadPropConst = `DEAD_PROP_CONST_${b}`;
      const liveTargetImport = `liveTargetImp_${c}`;
      const liveValueConst = `LIVE_VAL_CONST_${a}`;
      const liveValueImport = `liveValImp_${b}`;

      const targetExpr = nestedTarget
        ? [".", liveTargetImport, "sub"]
        : liveTargetImport;
      const setPropImportStmt = [
        "set-prop!",
        targetExpr,
        deadPropImport,
        liveValueConst,
      ];
      const setPropConstStmt = [
        "set-prop!",
        targetExpr,
        deadPropConst,
        ["array/make", liveValueImport],
      ];
      const bodyBlock = ["begin", setPropImportStmt, setPropConstStmt];

      const functions: Record<string, unknown>[] = [];
      const classes: Record<string, unknown>[] = [];
      const statements: unknown[] = [];

      if (site === "function") {
        functions.push({
          body: bodyBlock,
          export: true,
          name: "entryFn",
          params: [],
          returns: "void",
          runtimeOnly: true,
        });
      } else if (site === "method") {
        classes.push({
          export: true,
          methods: [
            {
              body: bodyBlock,
              name: "run",
              params: [],
              returns: "void",
            },
          ],
          name: "EntryClass",
        });
      } else if (site === "statement") {
        statements.push(setPropImportStmt, setPropConstStmt);
      } else {
        functions.push({
          body: ["return", ["lambda", [], bodyBlock]],
          export: true,
          name: "makeUpdater",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      }

      const deadImportEntryByKind: Record<
        typeof importKind,
        Record<string, unknown>
      > = {
        aliased: {
          from: "./dead-dep.ts",
          names: [`orig_${a} as ${deadPropImport}`],
        },
        default: { defaultName: deadPropImport, from: "./dead-dep.ts" },
        type: { from: "./dead-dep.ts", typeNames: [deadPropImport] },
        value: { from: "./dead-dep.ts", names: [deadPropImport] },
      };

      const spec: Record<string, unknown> = {
        ...(classes.length > 0 ? { classes } : {}),
        constants: [
          {
            export: false,
            name: deadPropConst,
            runtimeOnly: true,
            value: 0,
          },
          {
            export: false,
            name: liveValueConst,
            runtimeOnly: true,
            value: 1,
          },
        ],
        description:
          "property test spec for set-prop! property-name slot skipping in unused imports/constants analysis",
        dynamicTypes,
        ...(functions.length > 0 ? { functions } : {}),
        imports: [
          deadImportEntryByKind[importKind],
          {
            from: "./live-dep.ts",
            names: [liveTargetImport, liveValueImport],
          },
        ],
        module: "test-set-prop-unused-imports-constants",
        ...(statements.length > 0 ? { statements } : {}),
        target: "packages/metrics/src/tmp-set-prop-unused-imports-constants.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const findings = findUnusedSpecImportsAndConstants(spec);
      const flaggedImports = new Set(
        findings.filter((f) => f.kind === "import").map((f) => f.name)
      );
      const flaggedConsts = new Set(
        findings.filter((f) => f.kind === "private-constant").map((f) => f.name)
      );

      // Symbols appearing only in set-prop! property-name slot (node[2]) must be flagged as unused.
      expect(flaggedImports.has(deadPropImport)).toBe(true);
      expect(flaggedConsts.has(deadPropConst)).toBe(true);

      // Receiver (node[1]) and assigned value (node[3]) references remain live.
      expect(flaggedImports.has(liveTargetImport)).toBe(false);
      expect(flaggedImports.has(liveValueImport)).toBe(false);
      expect(flaggedConsts.has(liveValueConst)).toBe(false);

      // Parity with shared spec-unused-symbols analyzer.
      const sharedFindings = findUnusedSpecSymbols(spec);
      const sharedImportSyms = new Set(
        sharedFindings
          .filter(
            (f) => f.kind === "unused-import" || f.kind === "unused-type-import"
          )
          .map((f) => f.symbol)
      );
      const sharedConstSyms = new Set(
        sharedFindings
          .filter((f) => f.kind === "unused-const")
          .map((f) => f.symbol)
      );
      expect(flaggedImports).toEqual(sharedImportSyms);
      expect(flaggedConsts).toEqual(sharedConstSyms);
    },
    { arbitrary: { runs: 24 } }
  );
});
