/**
 * Property-based and formal TLA+/proof tests for the modular
 * `spec-unused-private-types` policy invariant
 * (`specs/metrics/spec-unused-private-types-kernel.lion.json`,
 * `specs/metrics/policy-spec-unused-private-types.lion.json`, and
 * `policy/invariants/spec-unused-private-types.json`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { evaluate, load, newDatabase } from "../lion.ts";
import {
  collectSpecUnusedPrivateTypesAtoms,
  collectUnusedPrivateSpecTypes,
  findUnusedPrivateSpecTypes,
  formatSpecUnusedPrivateTypesHint,
  formatUnusedPrivateTypeDiagnostic,
  specUnusedPrivateTypesExtension,
} from "../policy/spec-unused-private-types.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  advancePrivateTypeFixpoint,
  extractExportNameLocalBinding,
  extractPrivateDeclHeaderSuffix,
  extractPrivateDeclName,
  isPrivateTypeDeclKey,
  shouldFlagUnusedPrivateTypeDecl,
  stripPrivateDeclPrefix,
} from "../spec-unused-private-types-kernel.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension: spec-unused-private-types", () => {
  it.effect.prop(
    "flags unused private: type aliases and interfaces iff unreachable from live type positions or exportNames across generics, extends, casts, annotations, and masking traps",
    {
      declKind: Arbitrary.schema(
        Schema.Literals(["private-type", "private-interface"])
      ),
      headerShape: Arbitrary.schema(
        Schema.Literals(["plain", "generic", "defaulted-generic", "extends"])
      ),
      isExported: Schema.Boolean,
      sym: identArb,
      underscorePrefix: Schema.Boolean,
      usageSite: Arbitrary.schema(
        Schema.Literals([
          "unused",
          "fn-param",
          "fn-return",
          "as-cast",
          "ts-satisfies",
          "ts-call-t",
          "ts-inst",
          "define-type",
          "lambda-return",
          "class-field",
          "exported-interface-ref",
          "export-names",
          "export-names-type-alias",
          "quoted-only",
          "prop-only",
          "value-only-collision",
          "self-recursive-dead",
        ])
      ),
    },
    ({ declKind, headerShape, isExported, sym, underscorePrefix, usageSite }) =>
      Effect.gen(function* () {
        const baseName = underscorePrefix ? `_T_${sym}` : `T_${sym}`;
        const suffixByShape: Record<typeof headerShape, string> = {
          "defaulted-generic": "<U = string>",
          extends: declKind === "private-interface" ? " extends BaseShape" : "",
          generic: "<U>",
          plain: "",
        };
        const suffix = suffixByShape[headerShape];
        const rawKey = isExported
          ? `${baseName}${suffix}`
          : `private:${baseName}${suffix}`;

        // Verify kernel key parsing agrees with the generated key
        expect(isPrivateTypeDeclKey(rawKey)).toBe(!isExported);
        expect(extractPrivateDeclName(rawKey)).toBe(isExported ? "" : baseName);
        expect(extractPrivateDeclHeaderSuffix(rawKey)).toBe(
          isExported ? "" : suffix
        );
        expect(stripPrivateDeclPrefix(rawKey)).toBe(
          isExported ? "" : `${baseName}${suffix}`
        );

        let declBody = "readonly string[]";
        if (declKind === "private-interface") {
          declBody =
            usageSite === "self-recursive-dead"
              ? `{\n  readonly self?: ${baseName};\n}`
              : "{\n  readonly id: string;\n}";
        } else if (usageSite === "self-recursive-dead") {
          declBody = `readonly ${baseName}[]`;
        }

        const interfaces: Record<string, string> = {
          BaseShape: "{\n  readonly ok: boolean;\n}",
        };
        const types: Record<string, string> = {};
        if (declKind === "private-interface") {
          interfaces[rawKey] = declBody;
        } else {
          types[rawKey] = declBody;
        }

        if (usageSite === "exported-interface-ref") {
          interfaces.PublicConsumer = `{\n  readonly item: ${baseName};\n}`;
        }

        let fnBody: unknown = 1;
        let fnParams: unknown[] = [["inputObj", "Record<string, unknown>"]];
        let fnReturns = "unknown";
        const classes: Record<string, unknown>[] = [];
        const exportNames: string[] = [];

        if (usageSite === "fn-param") {
          fnParams = [["x", baseName]];
          fnBody = "x";
        } else if (usageSite === "fn-return") {
          fnReturns = baseName;
          fnBody = ["as", {}, "unknown"];
        } else if (usageSite === "as-cast") {
          fnBody = ["as", "inputObj", baseName];
        } else if (usageSite === "ts-satisfies") {
          fnBody = ["ts/satisfies", "inputObj", baseName];
        } else if (usageSite === "ts-call-t") {
          fnBody = ["ts/call-t", "identityFn", baseName, "inputObj"];
        } else if (usageSite === "ts-inst") {
          fnBody = ["ts/inst", "identityFn", baseName];
        } else if (usageSite === "define-type") {
          fnBody = [
            "begin",
            ["define", "localVal", "inputObj", baseName],
            ["return", "localVal"],
          ];
        } else if (usageSite === "lambda-return") {
          fnBody = ["lambda", [["x", "unknown"]], "x", baseName];
        } else if (usageSite === "class-field") {
          classes.push({
            export: true,
            fields: [{ name: "holder", type: baseName }],
            methods: [],
            name: "HolderClass",
          });
        } else if (usageSite === "export-names") {
          exportNames.push(baseName);
        } else if (usageSite === "export-names-type-alias") {
          exportNames.push(`type ${baseName} as Public_${baseName}`);
        } else if (usageSite === "quoted-only") {
          fnBody = ["quote", baseName];
        } else if (usageSite === "prop-only") {
          fnBody = [".", "inputObj", baseName];
        } else if (usageSite === "value-only-collision") {
          // A value-position identifier with the same spelling must NOT mask an unused private type
          fnBody = ["begin", ["define", baseName, 42], ["return", baseName]];
        }

        const spec: Record<string, unknown> = {
          classes,
          description: "Synthetic private type/interface test spec",
          exportNames,
          functions: [
            {
              body: fnBody,
              export: true,
              name: "entry",
              params: fnParams,
              returns: fnReturns,
              runtimeOnly: true,
            },
          ],
          interfaces,
          module: "test-private-types",
          target: "packages/metrics/src/test-private-types.ts",
          theorems: [],
          types,
        };

        const isReexported =
          usageSite === "export-names" ||
          usageSite === "export-names-type-alias";
        const isLiveTypeRef =
          usageSite === "fn-param" ||
          usageSite === "fn-return" ||
          usageSite === "as-cast" ||
          usageSite === "ts-satisfies" ||
          usageSite === "ts-call-t" ||
          usageSite === "ts-inst" ||
          usageSite === "define-type" ||
          usageSite === "lambda-return" ||
          usageSite === "class-field" ||
          usageSite === "exported-interface-ref";

        const expectedFlag = shouldFlagUnusedPrivateTypeDecl(
          rawKey,
          isReexported,
          isLiveTypeRef
        );

        const findings = findUnusedPrivateSpecTypes(spec);
        if (expectedFlag) {
          expect(findings).toHaveLength(1);
          const firstFinding = findings[0];
          expect(firstFinding).toBeDefined();
          if (firstFinding !== undefined) {
            expect(firstFinding.kind).toBe(declKind);
            expect(firstFinding.name).toBe(baseName);
            expect(firstFinding.key).toBe(rawKey);
            expect(firstFinding.detail).toBe(
              formatUnusedPrivateTypeDiagnostic(firstFinding)
            );
          }
        } else {
          expect(findings).toEqual([]);
        }

        // Verify Datalog policy rules & hints fire for the exact violation kind
        const lion = yield* load(join(REPOSITORY, CORE));
        const specRef = "specs/metrics/synthetic-private-types.lion.json";
        const extraAtoms = findings.map((f) => [
          f.kind === "private-interface"
            ? "spec_unused_private_interface"
            : "spec_unused_private_type",
          ["quote", specRef],
          ["quote", f.detail],
        ]);
        const facts: RepoFacts = emptyFacts({ extraAtoms });
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const expectedKind =
          declKind === "private-interface"
            ? "spec-unused-private-interface"
            : "spec-unused-private-type";
        const matching = report.violations.filter(
          (v) => v.kind === expectedKind && v.subject === specRef
        );
        if (expectedFlag) {
          expect(matching).toHaveLength(1);
          const firstMatch = matching[0];
          expect(firstMatch).toBeDefined();
          if (firstMatch !== undefined) {
            const hint = formatPolicyHint(firstMatch);
            expect(hint).toContain(specRef);
            expect(hint).toContain(rawKey);
            expect(formatSpecUnusedPrivateTypesHint(firstMatch)).toBe(hint);
          }
        } else {
          expect(matching).toEqual([]);
        }
      }),
    { arbitrary: { runs: 45 } }
  );

  it.effect.prop(
    "propagates liveness across joint value/type fixpoint chains, generic headers, extends clauses, and catches dead mutual cycles and dead private helper chains",
    {
      fnBase: identArb,
      typeA: identArb,
      typeB: identArb,
      topology: Arbitrary.schema(
        Schema.Literals([
          "dead-mutual-type-cycle",
          "live-type-chain",
          "live-extends-header-dep",
          "dead-extends-header-dep",
          "live-generic-default-dep",
          "live-private-fn-chain",
          "dead-private-fn-chain",
          "live-private-const-chain",
          "dead-private-const-chain",
        ])
      ),
    },
    ({ fnBase, topology, typeA, typeB }) =>
      Effect.gen(function* () {
        const nameA = `Alpha_${typeA}`;
        const nameB = `Beta_${typeB}`;
        const helperName = `helper_${fnBase}`;
        const constName = `CONST_${fnBase}`;

        const interfaces: Record<string, string> = {};
        const types: Record<string, string> = {};
        const constants: Record<string, unknown>[] = [];
        const functions: Record<string, unknown>[] = [];

        if (topology === "dead-mutual-type-cycle") {
          interfaces[`private:${nameA}`] = `{\n  readonly b: ${nameB};\n}`;
          types[`private:${nameB}`] = `{ readonly a: ${nameA} }`;
          functions.push({
            body: 1,
            export: true,
            name: "entry",
            params: [],
            returns: "number",
          });
        } else if (topology === "live-type-chain") {
          interfaces[`private:${nameA}`] = `{\n  readonly b: ${nameB};\n}`;
          types[`private:${nameB}`] = "readonly string[]";
          functions.push({
            body: "x",
            export: true,
            name: "entry",
            params: [["x", nameA]],
            returns: "unknown",
          });
        } else if (
          topology === "live-extends-header-dep" ||
          topology === "dead-extends-header-dep"
        ) {
          interfaces[`private:${nameB}`] = "{\n  readonly base: number;\n}";
          interfaces[`private:${nameA} extends ${nameB}`] =
            "{\n  readonly extra: string;\n}";
          functions.push({
            body: 1,
            export: true,
            name: "entry",
            params:
              topology === "live-extends-header-dep" ? [["x", nameA]] : [],
            returns: "number",
          });
        } else if (topology === "live-generic-default-dep") {
          types[`private:${nameB}`] = "number";
          interfaces[`private:${nameA}<T = ${nameB}>`] =
            "{\n  readonly val: T;\n}";
          functions.push({
            body: "x",
            export: true,
            name: "entry",
            params: [["x", nameA]],
            returns: "unknown",
          });
        } else if (
          topology === "live-private-fn-chain" ||
          topology === "dead-private-fn-chain"
        ) {
          types[`private:${nameA}`] = "string";
          functions.push(
            {
              body: "x",
              export: false,
              name: helperName,
              params: [["x", nameA]],
              returns: nameA,
            },
            {
              body:
                topology === "live-private-fn-chain"
                  ? [helperName, ["quote", "hi"]]
                  : 0,
              export: true,
              name: "entry",
              params: [],
              returns: "unknown",
            }
          );
        } else {
          // live-private-const-chain or dead-private-const-chain
          interfaces[`private:${nameA}`] = "{\n  readonly n: number;\n}";
          constants.push({
            export: false,
            name: constName,
            runtimeOnly: true,
            type: nameA,
            value: { n: 1 },
          });
          functions.push({
            body: topology === "live-private-const-chain" ? constName : 0,
            export: true,
            name: "entry",
            params: [],
            returns: "unknown",
          });
        }

        const findings = findUnusedPrivateSpecTypes({
          constants,
          description: "Fixpoint topology test",
          functions,
          interfaces,
          module: "fixpoint-topo",
          target: "packages/metrics/src/fixpoint-topo.ts",
          theorems: [],
          types,
        });

        const flaggedNames = findings.map((f) => f.name).sort();
        if (
          topology === "dead-mutual-type-cycle" ||
          topology === "dead-extends-header-dep"
        ) {
          expect(flaggedNames).toEqual([nameA, nameB].sort());
        } else if (
          topology === "dead-private-fn-chain" ||
          topology === "dead-private-const-chain"
        ) {
          expect(flaggedNames).toEqual([nameA]);
        } else {
          expect(flaggedNames).toEqual([]);
        }
      }),
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "filesystem collector and PolicyExtensionSpec report deterministic violations for synthetic repos and zero violations on the live Lion repository",
    {
      deadIface: identArb,
      deadType: identArb,
      liveType: identArb,
    },
    ({ deadIface, deadType, liveType }) =>
      Effect.gen(function* () {
        const tmpRoot = mkdtempSync(
          join(tmpdir(), "lion-unused-private-types-")
        );
        try {
          mkdirSync(join(tmpRoot, "specs/sub"), { recursive: true });
          const deadIfaceName = `DeadIface_${deadIface}`;
          const deadTypeName = `DeadType_${deadType}`;
          const liveTypeName = `LiveType_${liveType}`;
          const specPayload = {
            description: "Synthetic repo spec",
            functions: [
              {
                body: "x",
                export: true,
                name: "run",
                params: [["x", liveTypeName]],
                returns: liveTypeName,
              },
            ],
            interfaces: {
              PublicRow: "{\n  readonly ok: boolean;\n}",
              [`private:${deadIfaceName}`]: "{\n  readonly stale: number;\n}",
            },
            module: "synthetic-mod",
            target: "packages/metrics/src/synthetic-mod.ts",
            theorems: [],
            types: {
              [`private:${deadTypeName}<T>`]: "readonly T[]",
              [`private:${liveTypeName}`]: "string",
            },
          };
          writeFileSync(
            join(tmpRoot, "specs/sub/sample.lion.json"),
            `${JSON.stringify(specPayload, null, 2)}\n`,
            "utf8"
          );
          // Invalid JSON spec is ignored gracefully without throwing
          writeFileSync(
            join(tmpRoot, "specs/sub/broken.lion.json"),
            "{not-json",
            "utf8"
          );

          const records = collectUnusedPrivateSpecTypes(tmpRoot);
          expect(records).toHaveLength(2);
          expect(records.map((r) => r.kind)).toEqual([
            "private-interface",
            "private-type",
          ]);
          expect(
            records.every((r) => r.specRef === "specs/sub/sample.lion.json")
          ).toBe(true);

          const atoms = collectSpecUnusedPrivateTypesAtoms(tmpRoot);
          expect(specUnusedPrivateTypesExtension.name).toBe(
            "spec-unused-private-types"
          );
          expect(
            specUnusedPrivateTypesExtension.collectAtoms(tmpRoot, [])
          ).toEqual(atoms);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({ extraAtoms: atoms })
          );
          const ifaceV = report.violations.filter(
            (v) => v.kind === "spec-unused-private-interface"
          );
          const typeV = report.violations.filter(
            (v) => v.kind === "spec-unused-private-type"
          );
          expect(ifaceV).toHaveLength(1);
          expect(typeV).toHaveLength(1);
          const firstIfaceV = ifaceV[0];
          const firstTypeV = typeV[0];
          expect(firstIfaceV).toBeDefined();
          expect(firstTypeV).toBeDefined();
          if (firstIfaceV !== undefined) {
            expect(formatSpecUnusedPrivateTypesHint(firstIfaceV)).toContain(
              deadIfaceName
            );
          }
          if (firstTypeV !== undefined) {
            expect(formatSpecUnusedPrivateTypesHint(firstTypeV)).toContain(
              deadTypeName
            );
          }
          expect(
            formatSpecUnusedPrivateTypesHint({
              detail: "d",
              kind: "unrelated-kind",
              subject: "s",
            })
          ).toBeUndefined();

          // Kernel pure helper spot checks on random identifiers
          expect(
            extractExportNameLocalBinding(
              `type ${liveTypeName} as Out_${liveTypeName}`
            )
          ).toBe(liveTypeName);
          expect(advancePrivateTypeFixpoint(0, 2)).toBe(1);
          expect(advancePrivateTypeFixpoint(2, 2)).toBe(2);
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it("live Lion repository passes spec-unused-private-types with zero violations across all specs/**/*.lion.json", () => {
    const records = collectUnusedPrivateSpecTypes(REPOSITORY);
    expect(records).toEqual([]);
  });

  it.effect.prop(
    "TLA+ joint private type-alias & interface liveness fixpoint passes proof/invariant, proof/bmc (with injected-bug counterexample), proof/liveness under wf, and proof/refines",
    {
      totalIfaces: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 }))
      ),
      totalTypes: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 }))
      ),
    },
    ({ totalIfaces, totalTypes }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const totalAll = totalTypes + totalIfaces;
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
                    ["=", ["object/get", "s", ["quote", "liveTypes"]], 0],
                    ["=", ["object/get", "s", ["quote", "liveIfaces"]], 0],
                    [
                      "=",
                      ["object/get", "s", ["quote", "flaggedTypes"]],
                      totalTypes,
                    ],
                    [
                      "=",
                      ["object/get", "s", ["quote", "flaggedIfaces"]],
                      totalIfaces,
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
                      ["object/get", "s", ["quote", "liveTypes"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveTypes"]],
                      totalTypes,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveIfaces"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "liveIfaces"]],
                      totalIfaces,
                    ],
                    [
                      "=",
                      [
                        "number/add",
                        ["object/get", "s", ["quote", "liveTypes"]],
                        ["object/get", "s", ["quote", "flaggedTypes"]],
                      ],
                      totalTypes,
                    ],
                    [
                      "=",
                      [
                        "number/add",
                        ["object/get", "s", ["quote", "liveIfaces"]],
                        ["object/get", "s", ["quote", "flaggedIfaces"]],
                      ],
                      totalIfaces,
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
                        ["object/get", "s", ["quote", "liveTypes"]],
                        totalTypes,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveTypes"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "liveTypes"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedTypes"]],
                        [
                          "number/subtract",
                          ["object/get", "s", ["quote", "flaggedTypes"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveIfaces"]],
                        ["object/get", "s", ["quote", "liveIfaces"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedIfaces"]],
                        ["object/get", "s", ["quote", "flaggedIfaces"]],
                      ],
                    ],
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", ["quote", "liveIfaces"]],
                        totalIfaces,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveIfaces"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "liveIfaces"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedIfaces"]],
                        [
                          "number/subtract",
                          ["object/get", "s", ["quote", "flaggedIfaces"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveTypes"]],
                        ["object/get", "s", ["quote", "liveTypes"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedTypes"]],
                        ["object/get", "s", ["quote", "flaggedTypes"]],
                      ],
                    ],
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveTypes"]],
                        ["object/get", "s", ["quote", "liveTypes"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedTypes"]],
                        ["object/get", "s", ["quote", "flaggedTypes"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "liveIfaces"]],
                        ["object/get", "s", ["quote", "liveIfaces"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "flaggedIfaces"]],
                        ["object/get", "s", ["quote", "flaggedIfaces"]],
                      ],
                    ],
                  ],
                ],
                vars: {
                  flaggedIfaces: "value/integer?",
                  flaggedTypes: "value/integer?",
                  liveIfaces: "value/integer?",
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
                depth: 3,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "deadTypes"]], 0],
                    ["=", ["object/get", "s", ["quote", "deadIfaces"]], 1],
                    ["=", ["object/get", "s", ["quote", "gatePassed"]], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "deadTypes"]], 0],
                    ["=", ["object/get", "s2", ["quote", "deadTypes"]], 0],
                    [
                      "=",
                      ["object/get", "s2", ["quote", "deadIfaces"]],
                      ["object/get", "s", ["quote", "deadIfaces"]],
                    ],
                    ["=", ["object/get", "s2", ["quote", "gatePassed"]], 1],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "or",
                    ["=", ["object/get", "s", ["quote", "gatePassed"]], 0],
                    ["=", ["object/get", "s", ["quote", "deadIfaces"]], 0],
                  ],
                ],
                vars: {
                  deadIfaces: "value/integer?",
                  deadTypes: "value/integer?",
                  gatePassed: "value/integer?",
                },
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
                "begin",
                ["define", "lt", ["array/at", "s", 0]],
                ["define", "li", ["array/at", "s", 1]],
                ["define", "ft", ["array/at", "s", 2]],
                ["define", "fi", ["array/at", "s", 3]],
                [
                  "cond",
                  [["=", "act", ["quote", "stutter"]], "s"],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "expandType"]],
                      ["number/lessThan", "lt", totalTypes],
                    ],
                    [
                      "array/make",
                      ["number/add", "lt", 1],
                      "li",
                      ["number/subtract", "ft", 1],
                      "fi",
                    ],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "expandIface"]],
                      ["number/lessThan", "li", totalIfaces],
                    ],
                    [
                      "array/make",
                      "lt",
                      ["number/add", "li", 1],
                      "ft",
                      ["number/subtract", "fi", 1],
                    ],
                  ],
                  ["else", null],
                ],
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
                  ["quote", "expandType"],
                  ["quote", "expandIface"],
                ],
                init: [
                  "array/make",
                  ["array/make", 0, 0, totalTypes, totalIfaces],
                ],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 0]],
                q: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["array/at", "s", 0], totalTypes],
                    ["=", ["array/at", "s", 1], totalIfaces],
                    ["=", ["array/at", "s", 2], 0],
                    ["=", ["array/at", "s", 3], 0],
                  ],
                ],
                step: "jointStep",
                wf: [
                  "array/make",
                  ["quote", "expandType"],
                  ["quote", "expandIface"],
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
                    ["quote", "expandType"],
                    ["quote", "expandIface"],
                  ],
                  init: [
                    "array/make",
                    ["array/make", 0, 0, totalTypes, totalIfaces],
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
