import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { findUnusedSpecImportsAndConstants } from "../policy/spec-unused-imports-constants.ts";
import { findUnusedPrivateSpecTypes } from "../policy/spec-unused-private-types.ts";
import {
  collectGenericCalleeRefs,
  collectSpecExprRefs,
} from "../spec-expr-refs.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import {
  extractDottedRootPrefix,
  genericTypeArgSuffix,
  genericValuePrefix,
} from "../spec-unused-symbols-kernel.ts";

const identSchema = Schema.String.check(
  Schema.isPattern(/^[a-z][a-zA-Z0-9]{2,8}$/),
  Schema.isMinLength(3),
  Schema.isMaxLength(9)
);

const rawFormSchema = Schema.Literals([
  "ts/raw",
  "ts/type",
  "ts/expr",
  "ts/stmt",
]);

const mcallFormSchema = Schema.Literals([".call", "ts/opt-mcall"]);

describe("Unified spec-expr-refs walker & kernel slicing invariants", () => {
  it.prop(
    "genericValuePrefix and genericTypeArgSuffix strictly partition generic heads and method names so value/method prefixes never mask unused private types or local imports",
    {
      callee: identSchema,
      mcallForm: mcallFormSchema,
      methodName: identSchema,
      ns: identSchema,
      typeArg: identSchema,
    },
    ({ callee, mcallForm, methodName, ns, typeArg }) => {
      const mName = `m_${methodName}`;
      const cName = `c_${callee}`;
      const nsName = `ns_${ns}`;
      const tArg = `T_${typeArg}`;

      const genericMcall = `${mName}<${tArg}>`;
      expect(genericValuePrefix(genericMcall)).toBe(mName);
      expect(genericTypeArgSuffix(genericMcall)).toBe(`<${tArg}>`);

      const dottedGeneric = `${nsName}.${mName}<${tArg}>`;
      expect(genericValuePrefix(dottedGeneric)).toBe(`${nsName}.${mName}`);
      expect(genericTypeArgSuffix(dottedGeneric)).toBe(`<${tArg}>`);
      expect(extractDottedRootPrefix(`${nsName}.${mName}`)).toBe(nsName);

      // Direct collectGenericCalleeRefs separation
      const valSet = new Set<string>();
      const typeSet = new Set<string>();
      collectGenericCalleeRefs(`${cName}<${tArg}>`, valSet, typeSet);
      expect(valSet.has(cName)).toBe(true);
      expect(valSet.has(tArg)).toBe(false);
      expect(typeSet.has(tArg)).toBe(true);
      expect(typeSet.has(cName)).toBe(false);

      // Generic method call (.call / ts/opt-mcall) must NOT leak mName into valOut or typeOut,
      // and generic call head (`cName<tArg>`) must NOT leak cName into typeOut.
      const mVal = new Set<string>();
      const mType = new Set<string>();
      collectSpecExprRefs(
        [mcallForm, nsName, genericMcall],
        mVal,
        mType,
        false
      );
      expect(mVal.has(nsName)).toBe(true);
      expect(mVal.has(mName)).toBe(false);
      expect(mType.has(tArg)).toBe(true);
      expect(mType.has(mName)).toBe(false);

      // End-to-end check across ALL THREE analyzers:
      // - Unused import named `mName` must still be flagged even when `.call obj mName<tArg>` runs.
      // - Unused private type named `mName` AND `cName` must still be flagged by spec-unused-private-types.
      // - Live type arg `tArg` must NOT be flagged by any of the three analyzers.
      const spec = {
        functions: [
          {
            body: [
              "begin",
              [mcallForm, "obj", genericMcall],
              [`${cName}<${tArg}>`, 1],
            ],
            export: true,
            name: "entry",
            params: [["obj", "unknown"]],
            returns: "void",
            runtimeOnly: true,
          },
          {
            body: ["return", 1],
            export: false,
            name: cName,
            params: [["x", "number"]],
            returns: "number",
            runtimeOnly: true,
          },
        ],
        imports: [
          { from: "./dummy.ts", names: [mName] },
          { from: "./types.ts", typeNames: [tArg] },
        ],
        module: "test-generic-slice",
        target: "test.ts",
        tier: "compiled-module",
        types: {
          [`private:${mName}`]: "number",
          [`private:${cName}`]: "string",
          [`private:${tArg}`]: "boolean",
        },
      };

      const unusedSymbols = findUnusedSpecSymbols(spec);
      expect(
        unusedSymbols.some(
          (f) => f.kind === "unused-import" && f.symbol === mName
        )
      ).toBe(true);
      expect(unusedSymbols.some((f) => f.symbol === tArg)).toBe(false);

      const unusedImpConsts = findUnusedSpecImportsAndConstants(spec);
      expect(
        unusedImpConsts.some((f) => f.kind === "import" && f.name === mName)
      ).toBe(true);
      expect(unusedImpConsts.some((f) => f.name === tArg)).toBe(false);

      const unusedPrivTypes = findUnusedPrivateSpecTypes(spec);
      expect(
        unusedPrivTypes.some(
          (f) => f.kind === "private-type" && f.name === mName
        )
      ).toBe(true);
      expect(
        unusedPrivTypes.some(
          (f) => f.kind === "private-type" && f.name === cName
        )
      ).toBe(true);
      expect(unusedPrivTypes.some((f) => f.name === tArg)).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "ts/raw, ts/type, ts/expr, and ts/stmt string payloads tokenize uniformly across spec-unused-symbols, policy-spec-unused-imports-constants, and policy-spec-unused-private-types",
    {
      liveSym: identSchema,
      deadSym: identSchema,
      rawForm: rawFormSchema,
    },
    ({ deadSym, liveSym, rawForm }) => {
      const usedTok = `Used_${liveSym}`;
      const deadTok = `Dead_${deadSym}`;
      const spec = {
        constants: [
          {
            export: false,
            name: usedTok,
            runtimeOnly: true,
            type: "number",
            value: 1,
          },
          {
            export: false,
            name: deadTok,
            runtimeOnly: true,
            type: "number",
            value: 2,
          },
        ],
        functions: [
          {
            body: [rawForm, `return ${usedTok} as unknown`],
            export: true,
            name: "run",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        imports: [{ from: "./x.ts", names: [deadTok] }],
        module: "test-ts-raw-parity",
        target: "test.ts",
        tier: "compiled-module",
        types: {
          [`private:T_${liveSym}`]: "number",
          [`private:T_${deadSym}`]: "string",
        },
      };
      // Also reference private:T_${liveSym} inside a ts/type payload
      spec.functions.push({
        body: [rawForm, `const v: T_${liveSym} = 1; return v`],
        export: true,
        name: "runTyped",
        params: [],
        returns: "unknown",
        runtimeOnly: true,
      });

      const uSym = findUnusedSpecSymbols(spec);
      const uImp = findUnusedSpecImportsAndConstants(spec);
      const uPriv = findUnusedPrivateSpecTypes(spec);

      expect(uSym.some((f) => f.symbol === usedTok)).toBe(false);
      expect(uSym.some((f) => f.symbol === deadTok)).toBe(true);
      expect(uSym.some((f) => f.symbol === `T_${liveSym}`)).toBe(false);
      expect(uSym.some((f) => f.symbol === `T_${deadSym}`)).toBe(true);

      expect(uImp.some((f) => f.name === usedTok)).toBe(false);
      expect(uImp.some((f) => f.name === deadTok)).toBe(true);

      expect(uPriv.some((f) => f.name === `T_${liveSym}`)).toBe(false);
      expect(uPriv.some((f) => f.name === `T_${deadSym}`)).toBe(true);
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect(
    "Lion formal TLA+ model certifies sliced generic walking prevents masking (proof/invariant, negative proof/bmc, proof/liveness, and proof/refines)",
    () =>
      Effect.sync(() => {
        const prog = [
          "begin",
          [
            "define",
            "sliced_walker_safety",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "maskedMethod"], 0],
                    ["=", ["object/get", "s", "maskedCalleeType"], 0],
                    ["=", ["object/get", "s", "typeArgsCollected"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "maskedMethod"], 0],
                    ["=", ["object/get", "s", "maskedCalleeType"], 0],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "typeArgsCollected"],
                      0,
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
                      ["=", ["object/get", "s2", "maskedMethod"], 0],
                      ["=", ["object/get", "s2", "maskedCalleeType"], 0],
                      [
                        "=",
                        ["object/get", "s2", "typeArgsCollected"],
                        [
                          "number/add",
                          ["object/get", "s", "typeArgsCollected"],
                          1,
                        ],
                      ],
                    ],
                    [
                      "and",
                      ["=", ["object/get", "s2", "maskedMethod"], 0],
                      ["=", ["object/get", "s2", "maskedCalleeType"], 0],
                      [
                        "=",
                        ["object/get", "s2", "typeArgsCollected"],
                        ["object/get", "s", "typeArgsCollected"],
                      ],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "maskedMethod"], 0],
                    ["=", ["object/get", "s", "maskedCalleeType"], 0],
                  ],
                ],
                vars: {
                  maskedCalleeType: "value/integer?",
                  maskedMethod: "value/integer?",
                  typeArgsCollected: "value/integer?",
                },
              },
            ],
          ],
          [
            "define",
            "unsliced_mcall_masking_bug_bmc",
            [
              "proof/bmc",
              {
                bound: 2,
                init: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", "maskedMethod"], 0],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  ["=", ["object/get", "s2", "maskedMethod"], 1],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", "maskedMethod"], 0],
                ],
                vars: { maskedMethod: "value/integer?" },
              },
            ],
          ],
          [
            "define",
            "walker_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "s"],
                [["and", ["=", "act", "slice_generic"], ["=", "s", 0]], 1],
                [["and", ["=", "act", "emit_refs"], ["=", "s", 1]], 2],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "walker_liveness",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  "stutter",
                  "slice_generic",
                  "emit_refs",
                ],
                init: ["array/make", 0],
                p: 0,
                q: 2,
                sf: ["array/make"],
                step: "walker_step",
                wf: ["array/make", "slice_generic", "emit_refs"],
              },
            ],
          ],
          [
            "define",
            "walker_refines",
            [
              "proof/refines",
              {
                abstract: {
                  init: ["array/make", 0],
                  step: [
                    "lambda",
                    ["a1", "a2"],
                    [
                      "or",
                      ["=", "a2", "a1"],
                      ["and", ["=", "a1", 0], ["=", "a2", 1]],
                    ],
                  ],
                },
                concrete: {
                  actions: ["array/make", "slice_generic", "emit_refs"],
                  init: ["array/make", 0],
                  step: "walker_step",
                },
                map: [
                  "lambda",
                  ["s"],
                  ["cond", [["=", "s", 2], 1], ["else", 0]],
                ],
                maxStates: 20,
              },
            ],
          ],
          {
            bmcPhase: ["object/get", "unsliced_mcall_masking_bug_bmc", "phase"],
            bmcProved: [
              "object/get",
              "unsliced_mcall_masking_bug_bmc",
              "proved",
            ],
            bmcTraceLen: [
              "array/length",
              ["object/get", "unsliced_mcall_masking_bug_bmc", "trace"],
            ],
            invProved: ["object/get", "sliced_walker_safety", "proved"],
            invValid: ["proof/valid?", "sliced_walker_safety"],
            liveHolds: ["object/get", "walker_liveness", "holds"],
            liveValid: ["proof/valid?", "walker_liveness"],
            refHolds: ["object/get", "walker_refines", "refines"],
            refValid: ["proof/valid?", "walker_refines"],
          },
        ];
        const res = Effect.runSync(run(prog, stdlib)) as Record<
          string,
          unknown
        >;
        expect(res.invProved).toBe(true);
        expect(res.invValid).toBe(true);
        expect(res.bmcProved).toBe(false);
        expect(res.bmcPhase).toBe("property");
        expect(Number(res.bmcTraceLen)).toBeGreaterThan(0);
        expect(res.liveHolds).toBe(true);
        expect(res.liveValid).toBe(true);
        expect(res.refHolds).toBe(true);
        expect(res.refValid).toBe(true);
      })
  );
});
