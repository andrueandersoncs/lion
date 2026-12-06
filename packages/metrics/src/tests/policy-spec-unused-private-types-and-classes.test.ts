/**
 * Property-based and formal TLA+/proof tests for unused non-exported classes
 * and `private:` types/interfaces in the unified private liveness fixpoint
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
import {
  isPrivateTypeDecl,
  shouldFlagUnusedClass,
  shouldFlagUnusedPrivateType,
  typeDeclHeaderTail,
  typeDeclLocalName,
} from "../spec-unused-symbols-kernel.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("unused non-exported classes & private: types/interfaces: unified liveness fixpoint", () => {
  it.effect.prop(
    "flags non-exported classes via unified private liveness fixpoint across dead cycles, chains, inheritance, exportNames, statements, theorems, and policy/extractor gates",
    {
      clsBase: identArb,
      constBase: identArb,
      fnBase: identArb,
      impBase: identArb,
      isExported: Schema.Boolean,
      typeBase: identArb,
      underscorePrefix: Schema.Boolean,
      usageMode: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "self-recursive-dead",
          "mutual-cycle-dead",
          "exported-fn-new",
          "extends-from-exported-class",
          "top-level-statement",
          "export-names",
          "theorem-goal",
          "type-annotation-ref",
          "const-to-class-chain",
        ])
      ),
    },
    ({
      clsBase,
      constBase,
      fnBase,
      impBase,
      isExported,
      typeBase,
      underscorePrefix,
      usageMode,
    }) =>
      Effect.gen(function* () {
        const targetCls = underscorePrefix
          ? `_Class_${clsBase}`
          : `Class_${clsBase}`;
        const privIface = `Iface_${typeBase}`;
        const privType = `Alias_${typeBase}`;
        const privFn = `helper_${fnBase}`;
        const privConst = `CONST_${constBase}`;
        const depImp = `dep_${impBase}`;

        // Verified kernel predicate: leading `_` does not exempt dead classes.
        expect(shouldFlagUnusedClass(`_${clsBase}`, false, false)).toBe(true);
        expect(shouldFlagUnusedClass(clsBase, true, false)).toBe(false);
        expect(shouldFlagUnusedClass(clsBase, false, true)).toBe(false);
        expect(shouldFlagUnusedClass("", false, false)).toBe(false);

        const imports: Record<string, unknown>[] = [];
        const constants: Record<string, unknown>[] = [];
        const functions: Record<string, unknown>[] = [];
        const classes: Record<string, unknown>[] = [];
        const statements: unknown[] = [];
        const exportNames: string[] = [];
        const theorems: Record<string, unknown>[] = [];
        const interfaces: Record<string, string> = {};
        const types: Record<string, string> = {};

        if (usageMode === "self-recursive-dead") {
          classes.push({
            export: isExported,
            methods: [
              {
                body: ["return", ["new", targetCls]],
                name: "clone",
                params: [],
                returns: targetCls,
              },
            ],
            name: targetCls,
          });
        } else if (usageMode === "mutual-cycle-dead") {
          imports.push({ from: "./dep.ts", names: [depImp] });
          constants.push({
            export: false,
            name: privConst,
            runtimeOnly: true,
            value: [depImp],
          });
          interfaces[`private:${privIface}`] =
            `{ readonly alias: ${privType}; }`;
          types[`private:${privType}`] = `${targetCls} | null`;
          functions.push({
            body: [
              "begin",
              ["define", "_c", privConst],
              ["return", ["new", targetCls]],
            ],
            export: false,
            name: privFn,
            params: [],
            returns: privIface,
            runtimeOnly: true,
          });
          classes.push({
            export: isExported,
            methods: [
              {
                body: ["return", [privFn]],
                name: "next",
                params: [],
                returns: privIface,
              },
            ],
            name: targetCls,
          });
        } else if (usageMode === "const-to-class-chain") {
          imports.push({ from: "./dep.ts", names: [depImp] });
          types[`private:${privType}`] = `{ readonly inst: ${targetCls}; }`;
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
              type: privType,
              value: { inst: ["new", targetCls] },
            }
          );
          functions.push({
            body: ["return", [depImp]],
            export: false,
            name: privFn,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          });
          classes.push({
            export: isExported,
            methods: [
              {
                body: ["return", [privFn]],
                name: "run",
                params: [],
                returns: "unknown",
              },
            ],
            name: targetCls,
          });
        } else {
          classes.push({
            export: isExported,
            fields: [{ name: "value", type: "number" }],
            name: targetCls,
          });
          if (usageMode === "exported-fn-new") {
            functions.push({
              body: ["return", ["new", targetCls]],
              export: true,
              name: "makeInstance",
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            });
          } else if (usageMode === "extends-from-exported-class") {
            classes.push({
              export: true,
              extends: targetCls,
              name: "PublicSubClass",
            });
          } else if (usageMode === "top-level-statement") {
            statements.push(["new", targetCls]);
          } else if (usageMode === "export-names") {
            exportNames.push(`${targetCls} as PublicClassAlias`);
          } else if (usageMode === "theorem-goal") {
            theorems.push({
              goal: ["=", targetCls, targetCls],
              name: "class symbol is reflexive",
            });
          } else if (usageMode === "type-annotation-ref") {
            interfaces.PublicHolder = `{ readonly item: ${targetCls}; }`;
          }
        }

        const spec: LionModuleSpec = {
          classes: classes as unknown as NonNullable<LionModuleSpec["classes"]>,
          ...(constants.length > 0
            ? {
                constants: constants as unknown as NonNullable<
                  LionModuleSpec["constants"]
                >,
              }
            : {}),
          description: "property test spec for unused non-exported classes",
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
          module: "test-unused-private-classes",
          ...(statements.length > 0 ? { statements } : {}),
          target: "packages/metrics/src/tmp-unused-private-classes.ts",
          theorems: theorems as unknown as LionModuleSpec["theorems"],
          tier: "compiled-module",
          ...(Object.keys(types).length > 0 ? { types } : {}),
        };

        const targetExpectedDead =
          !isExported &&
          (usageMode === "unused" ||
            usageMode === "self-recursive-dead" ||
            usageMode === "mutual-cycle-dead");

        const findings = findUnusedSpecSymbols(spec);
        const clsFinding = findings.find(
          (f) => f.kind === "unused-class" && f.symbol === targetCls
        );
        expect(clsFinding !== undefined).toBe(targetExpectedDead);
        if (clsFinding !== undefined) {
          expect(formatUnusedSpecSymbolDiagnostic(clsFinding)).toContain(
            `unused non-exported class "${targetCls}"`
          );
        }

        if (usageMode === "mutual-cycle-dead") {
          const syms = new Set(findings.map((f) => `${f.kind}:${f.symbol}`));
          if (isExported) {
            expect(findings).toEqual([]);
          } else {
            expect(syms.has(`unused-class:${targetCls}`)).toBe(true);
            expect(syms.has(`unused-interface:${privIface}`)).toBe(true);
            expect(syms.has(`unused-type:${privType}`)).toBe(true);
            expect(syms.has(`unused-function:${privFn}`)).toBe(true);
            expect(syms.has(`unused-const:${privConst}`)).toBe(true);
            expect(syms.has(`unused-import:${depImp}`)).toBe(true);
          }
        } else if (usageMode === "const-to-class-chain") {
          expect(findings).toEqual([]);
        }

        const extractErrors = validateSpecExpressions(spec);
        expect(extractErrors.some((e) => e.includes(`"${targetCls}"`))).toBe(
          targetExpectedDead
        );

        const root = mkdtempSync(join(tmpdir(), "lion-spec-unused-cls-"));
        try {
          mkdirSync(join(root, "specs/demo"), { recursive: true });
          writeFileSync(
            join(root, `specs/demo/${clsBase}.lion.json`),
            JSON.stringify(spec)
          );
          const records = collectSpecUnusedSymbols(root);
          expect(records.some((r) => r.detail.includes(`"${targetCls}"`))).toBe(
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
              v.detail.includes(`"${targetCls}"`)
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
    "flags private: interfaces and type aliases across plain/generic/constrained/extends headers, dead cycles, public refs, exportNames, and policy/extractor gates",
    {
      declSection: Arbitrary.schema(Schema.Literals(["interfaces", "types"])),
      depBase: identArb,
      headerForm: Arbitrary.schema(
        Schema.Literals(["plain", "generic", "constrained", "extends"])
      ),
      isPrivate: Schema.Boolean,
      targetBase: identArb,
      underscorePrefix: Schema.Boolean,
      usageMode: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "self-recursive-dead",
          "mutual-cycle-dead",
          "public-type-ref",
          "exported-fn-param",
          "exported-class-field",
          "export-names",
          "as-cast-in-exported-fn",
          "live-chain-through-private-class",
        ])
      ),
    },
    ({
      declSection,
      depBase,
      headerForm,
      isPrivate,
      targetBase,
      underscorePrefix,
      usageMode,
    }) =>
      Effect.gen(function* () {
        const localName = underscorePrefix
          ? `_Type_${targetBase}`
          : `Type_${targetBase}`;
        const depType = `Dep_${depBase}`;
        const peerType = `Peer_${depBase}`;
        const helperCls = `HelperCls_${depBase}`;

        const effectiveHeader =
          declSection === "types" && headerForm === "extends"
            ? "constrained"
            : headerForm;

        const headerSuffixMap: Record<typeof effectiveHeader, string> = {
          constrained: `<T extends ${depType}>`,
          extends: ` extends ${depType}`,
          generic: "<T>",
          plain: "",
        };
        const headerSuffix = headerSuffixMap[effectiveHeader];

        const rawKey = isPrivate
          ? `private:${localName}${headerSuffix}`
          : `${localName}${headerSuffix}`;

        // Verify kernel header parsing & classification predicates.
        expect(isPrivateTypeDecl(rawKey)).toBe(isPrivate);
        expect(typeDeclLocalName(rawKey)).toBe(localName);
        expect(typeDeclHeaderTail(rawKey)).toBe(headerSuffix);
        expect(shouldFlagUnusedPrivateType(rawKey, false)).toBe(isPrivate);
        expect(shouldFlagUnusedPrivateType(rawKey, true)).toBe(false);
        expect(shouldFlagUnusedPrivateType("private:", false)).toBe(false);

        const imports: Record<string, unknown>[] = [];
        const functions: Record<string, unknown>[] = [];
        const classes: Record<string, unknown>[] = [];
        const exportNames: string[] = [];
        const interfaces: Record<string, string> = {};
        const types: Record<string, string> = {};

        const hasHeaderDep =
          effectiveHeader === "constrained" || effectiveHeader === "extends";
        if (hasHeaderDep || usageMode === "mutual-cycle-dead") {
          imports.push({ from: "./dep-types.ts", typeNames: [depType] });
        }

        const setTargetDecl = (body: string) => {
          if (declSection === "interfaces") {
            interfaces[rawKey] = body;
          } else {
            types[rawKey] = body;
          }
        };

        if (usageMode === "self-recursive-dead") {
          const selfRef =
            effectiveHeader === "generic" || effectiveHeader === "constrained"
              ? `${localName}<T>`
              : localName;
          setTargetDecl(`{ readonly next?: ${selfRef}; }`);
        } else if (usageMode === "mutual-cycle-dead") {
          const peerKey = `private:${peerType}`;
          const targetRef =
            effectiveHeader === "generic" || effectiveHeader === "constrained"
              ? `${localName}<${depType}>`
              : localName;
          setTargetDecl(`{ readonly peer: ${peerType}; }`);
          types[peerKey] =
            `{ readonly back: ${targetRef}; readonly dep: ${depType}; }`;
        } else {
          setTargetDecl("{ readonly ok: boolean; }");
          const targetUse =
            effectiveHeader === "generic" || effectiveHeader === "constrained"
              ? `${localName}<${hasHeaderDep ? depType : "string"}>`
              : localName;

          if (usageMode === "public-type-ref") {
            interfaces.PublicWrapper = `{ readonly inner: ${targetUse}; }`;
          } else if (usageMode === "exported-fn-param") {
            functions.push({
              body: ["return", "arg"],
              export: true,
              name: "identity",
              params: [["arg", targetUse]],
              returns: targetUse,
              runtimeOnly: true,
            });
          } else if (usageMode === "exported-class-field") {
            classes.push({
              export: true,
              fields: [{ name: "payload", type: targetUse }],
              name: "PublicBox",
            });
          } else if (usageMode === "export-names") {
            exportNames.push(`type ${localName} as PublicExportedType`);
          } else if (usageMode === "as-cast-in-exported-fn") {
            functions.push({
              body: ["return", ["as", "x", targetUse]],
              export: true,
              name: "coerce",
              params: [["x", "unknown"]],
              returns: "unknown",
              runtimeOnly: true,
            });
          } else if (usageMode === "live-chain-through-private-class") {
            classes.push({
              export: false,
              fields: [{ name: "data", type: targetUse }],
              name: helperCls,
            });
            functions.push({
              body: ["return", ["new", helperCls]],
              export: true,
              name: "createHelper",
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            });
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
          description: "property test spec for unused private types/interfaces",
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
          module: "test-unused-private-types",
          target: "packages/metrics/src/tmp-unused-private-types.ts",
          theorems: [],
          tier: "compiled-module",
          ...(Object.keys(types).length > 0 ? { types } : {}),
        };

        const expectedKind =
          declSection === "interfaces" ? "unused-interface" : "unused-type";
        const targetExpectedDead =
          isPrivate &&
          (usageMode === "unused" ||
            usageMode === "self-recursive-dead" ||
            usageMode === "mutual-cycle-dead");

        const findings = findUnusedSpecSymbols(spec);
        const targetFinding = findings.find(
          (f) => f.kind === expectedKind && f.symbol === localName
        );
        expect(targetFinding !== undefined).toBe(targetExpectedDead);
        if (targetFinding !== undefined) {
          const diag = formatUnusedSpecSymbolDiagnostic(targetFinding);
          expect(diag).toContain(
            declSection === "interfaces"
              ? `unused private interface "${localName}"`
              : `unused private type "${localName}"`
          );
          expect(diag).toContain(`"${rawKey}"`);
        }

        // Dead private types must not keep header-constraint or cyclic peer imports alive.
        const syms = new Set(findings.map((f) => `${f.kind}:${f.symbol}`));
        if (usageMode === "mutual-cycle-dead") {
          if (isPrivate) {
            expect(syms.has(`${expectedKind}:${localName}`)).toBe(true);
            expect(syms.has(`unused-type:${peerType}`)).toBe(true);
            expect(syms.has(`unused-type-import:${depType}`)).toBe(true);
          } else {
            expect(findings).toEqual([]);
          }
        } else if (
          (usageMode === "unused" || usageMode === "self-recursive-dead") &&
          hasHeaderDep
        ) {
          expect(syms.has(`unused-type-import:${depType}`)).toBe(isPrivate);
        } else if (!targetExpectedDead) {
          expect(findings).toEqual([]);
        }

        const extractErrors = validateSpecExpressions(spec);
        expect(extractErrors.some((e) => e.includes(`"${localName}"`))).toBe(
          targetExpectedDead
        );

        const root = mkdtempSync(join(tmpdir(), "lion-spec-unused-types-"));
        try {
          mkdirSync(join(root, "specs/demo"), { recursive: true });
          writeFileSync(
            join(root, `specs/demo/${targetBase}.lion.json`),
            JSON.stringify(spec)
          );
          const records = collectSpecUnusedSymbols(root);
          expect(records.some((r) => r.detail.includes(`"${localName}"`))).toBe(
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
              v.detail.includes(`"${localName}"`)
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
    "TLA+ unified 4-kind private liveness fixpoint (constants, functions, classes, private types) passes proof/invariant, proof/bmc (with injected-bug counterexample), proof/liveness with weak fairness, and proof/refines",
    {
      totalClasses: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 }))
      ),
      totalTypes: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 }))
      ),
    },
    ({ totalClasses, totalTypes }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const totalConsts = 1;
        const totalFns = 1;
        const totalAll = totalConsts + totalFns + totalClasses + totalTypes;

        const fGet = (v: string, f: string) => ["object/get", v, ["quote", f]];
        const same = (f: string) => ["=", fGet("s2", f), fGet("s", f)];
        const kinds = [
          { flagged: "flaggedConsts", live: "liveConsts", total: totalConsts },
          { flagged: "flaggedFns", live: "liveFns", total: totalFns },
          {
            flagged: "flaggedClasses",
            live: "liveClasses",
            total: totalClasses,
          },
          { flagged: "flaggedTypes", live: "liveTypes", total: totalTypes },
        ] as const;

        const stepKind = (target: (typeof kinds)[number], idx: number) => {
          const unchanged = kinds
            .filter((_, i) => i !== idx)
            .flatMap((k) => [same(k.live), same(k.flagged)]);
          return [
            "and",
            ["number/lessThan", fGet("s", target.live), target.total],
            [
              "=",
              fGet("s2", target.live),
              ["number/add", fGet("s", target.live), 1],
            ],
            [
              "=",
              fGet("s2", target.flagged),
              ["number/subtract", fGet("s", target.flagged), 1],
            ],
            ...unchanged,
          ];
        };

        const at = (i: number) => ["array/at", "s", i];
        const incAt = (idx: number) => [
          "array/make",
          ...kinds.map((_, i) =>
            i === idx ? ["number/add", at(i), 1] : at(i)
          ),
        ];

        const program = [
          "begin",
          [
            "define",
            "unifiedInv",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ...kinds.map((k) => ["=", fGet("s", k.live), 0]),
                    ...kinds.map((k) => ["=", fGet("s", k.flagged), k.total]),
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ...kinds.flatMap((k) => [
                      ["number/greaterThanOrEqualTo", fGet("s", k.live), 0],
                      ["number/lessThanOrEqualTo", fGet("s", k.live), k.total],
                      [
                        "=",
                        ["number/add", fGet("s", k.live), fGet("s", k.flagged)],
                        k.total,
                      ],
                    ]),
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    ...kinds.map((k, i) => stepKind(k, i)),
                    [
                      "and",
                      ...kinds.flatMap((k) => [same(k.live), same(k.flagged)]),
                    ],
                  ],
                ],
                vars: {
                  flaggedClasses: "value/integer?",
                  flaggedConsts: "value/integer?",
                  flaggedFns: "value/integer?",
                  flaggedTypes: "value/integer?",
                  liveClasses: "value/integer?",
                  liveConsts: "value/integer?",
                  liveFns: "value/integer?",
                  liveTypes: "value/integer?",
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
                bound: totalTypes + 2,
                init: ["lambda", ["s"], ["=", fGet("s", "liveTypes"), 0]],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "=",
                    fGet("s2", "liveTypes"),
                    ["number/add", fGet("s", "liveTypes"), 1],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    fGet("s", "liveTypes"),
                    totalTypes,
                  ],
                ],
                vars: { liveTypes: "value/integer?" },
              },
            ],
          ],
          [
            "define",
            "unifiedStep",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expandConst"]],
                    ["number/lessThan", at(0), totalConsts],
                  ],
                  incAt(0),
                ],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expandFn"]],
                    ["number/lessThan", at(1), totalFns],
                  ],
                  incAt(1),
                ],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expandClass"]],
                    ["number/lessThan", at(2), totalClasses],
                  ],
                  incAt(2),
                ],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "expandType"]],
                    ["number/lessThan", at(3), totalTypes],
                  ],
                  incAt(3),
                ],
                [["=", "act", ["quote", "stutter"]], "s"],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "unifiedLive",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  ["quote", "stutter"],
                  ["quote", "expandConst"],
                  ["quote", "expandFn"],
                  ["quote", "expandClass"],
                  ["quote", "expandType"],
                ],
                init: ["array/make", ["array/make", 0, 0, 0, 0]],
                p: [
                  "lambda",
                  ["s"],
                  ["and", ...kinds.map((_, i) => ["=", at(i), 0])],
                ],
                q: [
                  "lambda",
                  ["s"],
                  ["and", ...kinds.map((k, i) => ["=", at(i), k.total])],
                ],
                step: "unifiedStep",
                wf: [
                  "array/make",
                  ["quote", "expandConst"],
                  ["quote", "expandFn"],
                  ["quote", "expandClass"],
                  ["quote", "expandType"],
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
            "unifiedRef",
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
                    ["quote", "expandClass"],
                    ["quote", "expandType"],
                  ],
                  init: ["array/make", ["array/make", 0, 0, 0, 0]],
                  step: "unifiedStep",
                },
                map: [
                  "lambda",
                  ["s"],
                  [
                    "number/add",
                    ["number/add", at(0), at(1)],
                    ["number/add", at(2), at(3)],
                  ],
                ],
              },
            ],
          ],
          {
            bmcBugProved: ["object/get", "bmcBug", ["quote", "proved"]],
            invProved: ["object/get", "unifiedInv", ["quote", "proved"]],
            invValid: [
              "proof/valid?",
              ["object/get", "unifiedInv", ["quote", "proof"]],
            ],
            liveProved: ["object/get", "unifiedLive", ["quote", "proved"]],
            liveValid: ["proof/valid?", "unifiedLive"],
            refProved: ["object/get", "unifiedRef", ["quote", "proved"]],
            refValid: ["proof/valid?", "unifiedRef"],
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
