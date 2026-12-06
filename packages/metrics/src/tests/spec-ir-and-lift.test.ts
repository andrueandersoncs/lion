import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { emitSpecJsonSchemaText, verifyLiftedSpec } from "../../extract.ts";
import {
  emitModuleRaw,
  type LionModuleSpec,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import {
  buildSpecJsonSchema,
  findBareUndefinedOrNullStrings,
  findConstReassignments,
  SPEC_SCHEMA_ALLOWED_KEYS,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
  validateSpecSchema,
} from "../spec-grammar-rules.ts";
import { liftTypeScriptToSpec } from "../spec-lift.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const identArb = safeIdentArb;

const OPTIONS = { arbitrary: { runs: 40 } };

describe("Wave B: single-source Spec IR pre-emit static checks, --schema, and TS->Spec lifter", () => {
  it.prop(
    "findConstReassignments and validateSpecAst catch immutable define + set!, respect let shadowing, and flag dotted local literals and bare nullish strings",
    {
      fieldName: identArb,
      fnName: identArb,
      initVal: int(-50, 50),
      localName: identArb,
      nextVal: int(-50, 50),
    },
    ({ fieldName, fnName, initVal, localName, nextVal }) => {
      const badConstBody = [
        "begin",
        ["define", localName, initVal],
        ["set!", localName, nextVal],
        ["return", localName],
      ];
      const constErrs = findConstReassignments(
        badConstBody,
        `function ${fnName}`
      );
      expect(constErrs.length).toBe(1);
      expect(constErrs[0]).toContain(
        `cannot reassign immutable const "${localName}"`
      );
      expect(constErrs[0]).toContain(`["let", "${localName}"`);

      // Shadowing via `let` in an inner block is valid and never flagged
      const shadowedLetBody = [
        "begin",
        ["define", localName, initVal],
        ["block", ["let", localName, initVal], ["set!", localName, nextVal]],
        ["return", localName],
      ];
      expect(
        findConstReassignments(shadowedLetBody, `function ${fnName}`)
      ).toEqual([]);

      // validateSpecAst catches const reassignment, dotted-local literal, bare undefined/null, and bad theorem shapes
      const badSpec = {
        constants: [
          {
            export: true,
            name: "LIMIT",
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        description: "synthetic invalid spec",
        functions: [
          {
            body: [
              "begin",
              ["define", localName, initVal],
              ["set!", localName, nextVal],
              ["define", "missingVal", "undefined"],
              ["return", `${localName}.${fieldName}`],
            ],
            export: true,
            name: fnName,
            params: [["opt", "number | undefined", "null"]],
            returns: "number | undefined",
            runtimeOnly: true,
          },
        ],
        module: "test-invalid-ir",
        target: "packages/metrics/src/test-invalid-ir.ts",
        theorems: [
          {
            claim: ["=", 1, 1],
            name: "missing goal theorem",
            vars: ["?x"],
          },
        ],
        tier: "verified-kernel",
      } as unknown as LionModuleSpec;

      const errs = validateSpecAst(badSpec, new Map());
      expect(
        errs.some((e) => e.includes("cannot reassign immutable const"))
      ).toBe(true);
      expect(
        errs.some((e) =>
          e.includes(`bare dotted string "${localName}.${fieldName}"`)
        )
      ).toBe(true);
      expect(errs.some((e) => e.includes('bare string "undefined"'))).toBe(
        true
      );
      expect(errs.some((e) => e.includes('bare string "null"'))).toBe(true);
      expect(errs.some((e) => e.includes('unknown theorem key "vars"'))).toBe(
        true
      );
      expect(errs.some((e) => e.includes('unknown theorem key "claim"'))).toBe(
        true
      );
      expect(
        errs.some((e) =>
          e.includes('prove theorem requires a non-empty array "goal"')
        )
      ).toBe(true);

      // findBareUndefinedOrNullStrings flags unquoted strings and ignores ["quote", ...] and ["undefined"]/["null"]
      expect(
        findBareUndefinedOrNullStrings(
          [
            "array/make",
            "undefined",
            "null",
            ["undefined"],
            ["null"],
            ["quote", "undefined"],
          ],
          "test"
        ).length
      ).toBe(2);
    },
    OPTIONS
  );

  it("buildSpecJsonSchema and --schema emit Draft 2020-12 JSON Schema covering every canonical section and operator", () => {
    const schema = buildSpecJsonSchema();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$ref).toBe("#/$defs/module");
    const defs = schema.$defs as Record<string, Record<string, unknown>>;
    for (const section of Object.keys(SPEC_SCHEMA_ALLOWED_KEYS)) {
      expect(defs[section]).toBeDefined();
      expect(defs[section]?.additionalProperties).toBe(false);
    }
    expect(schema["x-supported-operators"]).toEqual(SUPPORTED_SPEC_OPERATORS);
    const parsedCli = JSON.parse(emitSpecJsonSchemaText()) as Record<
      string,
      unknown
    >;
    expect(parsedCli.$schema).toBe(
      "https://json-schema.org/draft/2020-12/schema"
    );
  });

  it.prop(
    "liftTypeScriptToSpec lifts typed TypeScript modules into schema-valid LionModuleSpec that compiles cleanly via emitModuleRaw",
    {
      base: int(1, 20),
      fnName: identArb,
      modSlug: identArb,
      step: int(1, 10),
    },
    ({ base, fnName, modSlug, step }) => {
      const tsSource = `
export interface Point {
  readonly x: number;
  readonly y: number;
}

export const BASE_OFFSET: number = ${base};

export const ${fnName} = (items: readonly number[], limit: number = ${step}): number => {
  const kept: number[] = [];
  let total = BASE_OFFSET;
  for (const item of items) {
    if (item > limit) {
      total += item;
      kept.push(item);
    } else {
      total += 1;
    }
  }
  const pairs: readonly (readonly [number, number])[] = kept.map((v) => [v, v]);
  const inspect = (x: unknown): boolean => typeof x === "number";
  const labeled = [{ x: total, y: pairs.length }].map(({ x, y }) => \`\${x}:\${y}\`);
  const sums = pairs.map(([a, b]) => a + b);
  return labeled.length + sums.length + (inspect(total) ? total : 0);
};
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        description: "Property lifted module",
        moduleName: `lifted-${modSlug}`,
        targetPath: `packages/metrics/src/lifted-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      expect(validateSpecSchema(spec)).toEqual([]);
      expect(validateSpecAst(spec, new Map())).toEqual([]);

      const emitted = emitModuleRaw(
        spec,
        `specs/metrics/lifted-${modSlug}.lion.json`,
        []
      );
      expect(emitted).toContain("export interface Point");
      expect(emitted).toContain(`export const BASE_OFFSET: number = ${base};`);
      expect(emitted).toContain(`export const ${fnName} =`);
      expect(emitted).toContain("const kept: number[] = [] as number[];");
      expect(emitted).toContain("(x: unknown): boolean =>");
      expect(emitted).toContain("const x = __p0.x;");
      expect(emitted).toContain("const y = __p0.y;");
      expect(emitted).toContain("const a = __p0[0];");
      expect(emitted).toContain("const b = __p0[1];");
      expect(emitted).toContain("let total = BASE_OFFSET;");
      expect(emitted).toContain("for (const item of items)");
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec handles destructuring across all 4 binding sites, typed empty collections, and passes verifyLiftedSpec fail-closed validation",
    {
      aVal: int(1, 50),
      bVal: int(1, 50),
      fnName: identArb,
      modSlug: identArb,
    },
    ({ aVal, bVal, fnName, modSlug }) => {
      const tsSource = `
export interface PairInput {
  readonly left: number;
  readonly right?: number | undefined;
  readonly meta: { readonly label: string };
}

export function ${fnName}(
  { left, right = ${bVal}, meta: { label } }: PairInput,
  [head, ...tail]: readonly number[]
): number {
  const { left: copyLeft } = { left: left + ${aVal} };
  let [first, second = 0] = [head, tail.length];
  const counts: Map<string, number> = new Map();
  const seen: Set<string> = new Set();
  const index: Record<string, number> = {};
  const pairs: readonly (readonly [string, number])[] = [[label, copyLeft]];
  for (const [key, val] of pairs) {
    counts.set(key, val);
    seen.add(key);
    index[key] = val;
  }
  const items: readonly { readonly n: number }[] = [{ n: first }, { n: second }];
  let sum = right;
  for (const { n } of items) {
    sum += n;
  }
  const mapped = items.map(({ n }: { readonly n: number }) => n + 1);
  const hasKey = label in index;
  const errNote = new Error(label) instanceof Error ? 1 : 0;
  return sum + mapped.length + counts.size + seen.size + (hasKey ? errNote : 0);
}
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        description: "All-sites destructuring property test",
        moduleName: `destr-${modSlug}`,
        targetPath: `packages/metrics/src/destr-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);

      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/destr-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      expect(verified.emitted).toBeDefined();

      const code = verified.emitted ?? "";
      // Top-level destructured params -> synthetic __p0, __p1 with defaults + nested + rest slice
      expect(code).toContain(
        `export function ${fnName}(__p0: PairInput, __p1: readonly number[]): number`
      );
      expect(code).toContain("const left = __p0.left;");
      expect(code).toContain(`const right = __p0.right ?? ${bVal};`);
      expect(code).toContain("const label = __d0.label;");
      expect(code).toContain("const head = __p1[0];");
      expect(code).toContain("const tail = __p1.slice(1);");
      // Local const/let destructuring spliced directly into enclosing block (not inner-scoped!)
      expect(code).toContain("const copyLeft = __d1.left;");
      expect(code).toContain("let first = __d2[0];");
      expect(code).toContain("let second = __d2[1] ?? 0;");
      // Typed empty collections preserved via `as`
      expect(code).toContain("new Map() as Map<string, number>");
      expect(code).toContain("new Set() as Set<string>");
      expect(code).toContain("as Record<string, number>");
      // for-of destructuring (both array & object patterns)
      expect(code).toContain("for (const __item3 of pairs)");
      expect(code).toContain("const key = __item3[0];");
      expect(code).toContain("const val = __item3[1];");
      expect(code).toContain("for (const __item4 of items)");
      expect(code).toContain("const n = __item4.n;");
      // Typed destructured lambda parameter
      expect(code).toContain("(__p0: { readonly n: number }) =>");

      // Fail-closed check: corrupting the spec fails verifyLiftedSpec
      const corrupted = {
        ...spec,
        functions: [
          {
            body: [
              "begin",
              ["define", "x", 1],
              ["set!", "x", 2],
              ["return", "x"],
            ],
            export: true,
            name: "broken",
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      } as unknown as LionModuleSpec;
      const failed = verifyLiftedSpec(
        corrupted,
        `specs/metrics/broken-${modSlug}.lion.json`
      );
      expect(failed.ok).toBe(false);
      expect(
        failed.errors.some((e) => e.includes("cannot reassign immutable const"))
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "validateSpecAst enforces uniform bare-global rejection across dot and call forms with zero SPECIAL_WALKERS/walkCallForm shadowing",
    {
      globalName: Arbitrary.schema(
        Schema.Literals([
          "Array",
          "Buffer",
          "JSON",
          "Math",
          "Object",
          "Promise",
        ] as const)
      ),
      methodName: identArb,
      modSlug: identArb,
    },
    ({ globalName, methodName, modSlug }) => {
      // Dot/method and type-arg forms live exclusively in SPECIAL_WALKER_HEADS; ts/call lives in walkCallForm.
      for (const specialHead of [
        ".",
        "?.",
        ".call",
        "ts/opt-mcall",
        "ts/call-t",
        "ts/inst",
      ]) {
        expect(SPECIAL_WALKER_HEADS.has(specialHead)).toBe(true);
      }
      expect(SPECIAL_WALKER_HEADS.has("ts/call")).toBe(false);

      const forms: readonly {
        readonly expr: unknown;
        readonly head: string;
      }[] = [
        { expr: [".", globalName, methodName], head: "." },
        { expr: ["?.", globalName, methodName], head: "?." },
        { expr: [".call", globalName, methodName], head: ".call" },
        {
          expr: ["ts/opt-mcall", globalName, methodName],
          head: "ts/opt-mcall",
        },
        { expr: ["ts/call", globalName, 1], head: "ts/call" },
        { expr: ["ts/call-t", globalName, "string", 1], head: "ts/call-t" },
        { expr: ["ts/inst", globalName, "string"], head: "ts/inst" },
      ];
      for (const { expr, head } of forms) {
        const badSpec = {
          description: "bare global parity check",
          functions: [
            {
              body: ["return", expr],
              export: true,
              name: "probe",
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            },
          ],
          module: `parity-${modSlug}`,
          target: `packages/metrics/src/parity-${modSlug}.ts`,
          theorems: [],
          tier: "compiled-module",
        } as unknown as LionModuleSpec;
        const errs = validateSpecAst(badSpec, new Map());
        expect(
          errs.some(
            (e) =>
              e.includes(`bare global "${globalName}" in "${head}"`) &&
              e.includes(`["global", "${globalName}"]`)
          )
        ).toBe(true);
      }

      // Wrapping with ["global", globalName] passes across all forms
      const okSpec = {
        description: "wrapped global parity check",
        functions: [
          {
            body: [
              "begin",
              ["define", "a", [".", ["global", globalName], methodName]],
              ["define", "b", [".call", ["global", globalName], methodName]],
              ["define", "c", ["ts/call", ["global", globalName], "a", "b"]],
              [
                "define",
                "d",
                ["ts/call-t", ["global", globalName], "string", "c"],
              ],
              ["define", "e", ["ts/inst", ["global", globalName], "string"]],
              ["return", ["array/make", "d", "e"]],
            ],
            export: true,
            name: "probeOk",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: `parity-ok-${modSlug}`,
        target: `packages/metrics/src/parity-ok-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec lifts import.meta, Effect.gen + yield*, generic typeParams, and chained afterFunctions constants with zero raw fallbacks",
    {
      fnName: identArb,
      modSlug: identArb,
      seed: int(1, 50),
    },
    ({ fnName, modSlug, seed }) => {
      const tsSource = `
import { Effect } from "effect";

export const HERE: string = import.meta.dirname;
export const SEEDED: number = ${fnName}(${seed});
export const CHAINED: number = SEEDED + 1;

export const ${fnName} = <T>(value: T): number => (value === undefined ? 0 : ${seed});

export const runEffect = <A>(value: A): Effect.Effect<A> =>
  Effect.gen(function* () {
    const out = yield* Effect.succeed(value);
    return out;
  });
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        description: "Stage 8 lifter upgrades property test",
        moduleName: `upgrade-${modSlug}`,
        targetPath: `packages/metrics/src/upgrade-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/upgrade-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      const code = verified.emitted ?? "";
      expect(code).toContain("import.meta.dirname");
      expect(code).toContain(`export const ${fnName} = <T>(`);
      expect(code).toContain("export const runEffect = <A>(");
      expect(code).toContain("Effect.gen(function* ()");
      expect(code).toContain("yield* Effect.succeed(value)");
      // SEEDED and CHAINED must be emitted AFTER fnName
      expect(code.indexOf(`export const ${fnName} =`)).toBeLessThan(
        code.indexOf("export const SEEDED")
      );
      expect(code.indexOf("export const SEEDED")).toBeLessThan(
        code.indexOf("export const CHAINED")
      );
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec rewrites import * as ns namespace imports into named/typeNames imports and preserves leading file JSDoc into spec.description",
    {
      fnName: identArb,
      modSlug: identArb,
      nsAlias: identArb,
      summaryWord: identArb,
    },
    ({ fnName, modSlug, nsAlias, summaryWord }) => {
      const tsSource = `/**
 * Leading summary for ${summaryWord} module.
 * Second line of prose.
 * @module ${modSlug}
 */
import * as ${nsAlias} from "typescript";

export type AliasNode = ${nsAlias}.Node;
export interface AliasHolder {
  readonly sf: ${nsAlias}.SourceFile;
}

export const ${fnName} = (src: string): ${nsAlias}.SyntaxKind => {
  const sf = ${nsAlias}.createSourceFile("x.ts", src, ${nsAlias}.ScriptTarget.Latest, true);
  const castNode = sf as ${nsAlias}.Node;
  return castNode.kind === ${nsAlias}.SyntaxKind.SourceFile
    ? ${nsAlias}.SyntaxKind.SourceFile
    : ${nsAlias}.SyntaxKind.Unknown;
};
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        moduleName: `ns-${modSlug}`,
        targetPath: `packages/metrics/src/ns-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      expect(spec.description).toBe(
        `Leading summary for ${summaryWord} module. Second line of prose.`
      );

      // Explicit options.description takes precedence over leading JSDoc
      const overrideRes = liftTypeScriptToSpec(tsSource, {
        description: `Explicit ${summaryWord}`,
        moduleName: `ns-${modSlug}`,
        targetPath: `packages/metrics/src/ns-${modSlug}.ts`,
      });
      expect(overrideRes.spec.description).toBe(`Explicit ${summaryWord}`);

      const tsImp = (spec.imports ?? []).find((i) => i.from === "typescript");
      expect(tsImp).toBeDefined();
      expect(tsImp?.names).toEqual([
        "ScriptTarget",
        "SyntaxKind",
        "createSourceFile",
      ]);
      // SyntaxKind is used at runtime AND as a return type; it must not duplicate in typeNames
      expect(tsImp?.typeNames).toEqual(["Node", "SourceFile"]);

      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/ns-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      const code = verified.emitted ?? "";
      const codeBody = code.split("\n").slice(1).join("\n");
      expect(codeBody).not.toMatch(new RegExp(`\\b${nsAlias}\\.`));
      expect(code).toContain("createSourceFile(");
      expect(code).toContain("ScriptTarget.Latest");
      expect(code).toContain("SyntaxKind.SourceFile");

      // Bare namespace value usage emits a loud warning instead of silently breaking
      const bareSource = `import * as ${nsAlias} from "typescript";
export const leak = (): unknown => ${nsAlias};
`;
      const bareRes = liftTypeScriptToSpec(bareSource, {
        moduleName: `ns-bare-${modSlug}`,
        targetPath: `packages/metrics/src/ns-bare-${modSlug}.ts`,
      });
      expect(
        bareRes.warnings.some((w) =>
          w.includes(`Namespace import "${nsAlias}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "validateSpecAst rejects 1-arg string replace/replaceAll .call forms and spec-lift lowers satisfies expressions natively",
    {
      fnName: identArb,
      method: Arbitrary.schema(
        Schema.Literals(["replace", "replaceAll"] as const)
      ),
      modSlug: identArb,
    },
    ({ fnName, method, modSlug }) => {
      const badSpec = {
        description: "missing replacement arg guard",
        functions: [
          {
            body: ["return", [".call", "s", method, ["quote", "a"]]],
            export: true,
            name: fnName,
            params: [["s", "string"]],
            returns: "string",
            runtimeOnly: true,
          },
        ],
        module: `rep-bad-${modSlug}`,
        target: `packages/metrics/src/rep-bad-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;
      const badErrs = validateSpecAst(badSpec, new Map());
      expect(
        badErrs.some((e) => e.includes(`"${method}" requires 2 arguments`))
      ).toBe(true);

      const goodSpec = {
        ...badSpec,
        functions: [
          {
            body: [
              "return",
              [".call", "s", method, ["quote", "a"], ["quote", "b"]],
            ],
            export: true,
            name: fnName,
            params: [["s", "string"]],
            returns: "string",
            runtimeOnly: true,
          },
        ],
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(goodSpec, new Map())).toEqual([]);

      const satSource = `/** Validates satisfies lifting. */
export interface Box {
  readonly value: number;
}
export const ${fnName} = (n: number): Box => ({ value: n } satisfies Box);
`;
      const { spec, warnings } = liftTypeScriptToSpec(satSource, {
        moduleName: `sat-${modSlug}`,
        targetPath: `packages/metrics/src/sat-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/sat-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      expect(verified.emitted ?? "").toContain("satisfies Box");
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec unwraps string-literal keys inside object spread literals without double-quoting",
    {
      fnName: identArb,
      keyNs: identArb,
      keyLeaf: identArb,
      modSlug: identArb,
    },
    ({ fnName, keyLeaf, keyNs, modSlug }) => {
      const key = `${keyNs}/${keyLeaf}?`;
      const tsSource = `/** Validates spread string-literal property key unwrapping. */
export const ${fnName} = (base: Record<string, unknown>, v: number): Record<string, unknown> => ({
  ...base,
  "${key}": v,
});
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        moduleName: `spread-key-${modSlug}`,
        targetPath: `packages/metrics/src/spread-key-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/spread-key-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      const emitted = verified.emitted ?? "";
      expect(emitted).toContain(`"${key}": v`);
      expect(emitted).not.toContain(`\\"`);
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec lowers try/finally, try/catch/finally, and computed object keys natively without silent drops",
    {
      fnName: identArb,
      keyVar: identArb,
      modSlug: identArb,
    },
    ({ fnName, keyVar, modSlug }) => {
      const tsSource = `/** Validates try-finally and computed object keys. */
export const ${fnName} = (${keyVar}: string, v: number): Record<string, number> => {
  let cleaned = 0;
  try {
    return { [${keyVar}]: v, fixed: cleaned };
  } finally {
    cleaned = 1;
  }
};

export const withCatchFinally = (x: number): number => {
  let out = x;
  try {
    out += 1;
  } catch (_e) {
    out = 0;
  } finally {
    out += 2;
  }
  return out;
};
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        moduleName: `try-comp-${modSlug}`,
        targetPath: `packages/metrics/src/try-comp-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/try-comp-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      const emitted = verified.emitted ?? "";
      expect(emitted).toContain(`[${keyVar}]: v`);
      expect(emitted).toContain("} finally {");
      expect(emitted).toContain("cleaned = 1;");
      expect(emitted).toContain("out += 2;");
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec preserves interface extends heritage clauses without dropping inherited members",
    {
      baseName: identArb,
      childName: identArb,
      keywordSubstr: Arbitrary.schema(
        Schema.Literals(["fac", "int", "exp", "ace", "ort"] as const)
      ),
      modSlug: identArb,
    },
    ({ baseName, childName, keywordSubstr, modSlug }) => {
      if (
        baseName === childName ||
        baseName === keywordSubstr ||
        childName === keywordSubstr
      ) {
        return;
      }
      const tsSource = `/** Validates interface extends preservation. */
export interface ${baseName} {
  readonly baseField: string;
}
export interface ${keywordSubstr} {
  readonly kwField: boolean;
}
export interface ${childName} extends ${baseName}, ${keywordSubstr} {
  readonly extra: number;
}
export const readBase = (item: ${childName}): string => item.baseField;
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        moduleName: `iface-ext-${modSlug}`,
        targetPath: `packages/metrics/src/iface-ext-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/iface-ext-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      expect(verified.emitted ?? "").toContain(
        `export interface ${keywordSubstr} {`
      );
      expect(verified.emitted ?? "").toContain(
        `export interface ${childName} extends ${baseName}, ${keywordSubstr}`
      );
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec preserves default initializers, optional ?, and rest ... parameters on inner lambdas",
    {
      defVal: identArb,
      modSlug: identArb,
      paramName: identArb,
    },
    ({ defVal, modSlug, paramName }) => {
      const tsSource = `/** Validates inner lambda default, optional, and rest parameter preservation. */
export const makeApi = () => ({
  withDefault: (${paramName} = "${defVal}") => ${paramName},
  withOptional: (a: string, opt?: string) => opt ?? a,
  withRest: (...items: readonly string[]) => items.length,
});
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        moduleName: `lambda-params-${modSlug}`,
        targetPath: `packages/metrics/src/lambda-params-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/lambda-params-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      const emitted = verified.emitted ?? "";
      expect(emitted).toContain(`${paramName} = "${defVal}"`);
      expect(emitted).toContain("opt?: string");
      expect(emitted).toContain("...items: readonly string[]");
    },
    OPTIONS
  );

  it.prop(
    "liftTypeScriptToSpec lowers for-await and default imports natively and warns fail-closed on unsupported object accessors",
    {
      defSym: identArb,
      itemVar: identArb,
      modSlug: identArb,
    },
    ({ defSym, itemVar, modSlug }) => {
      const cleanSource = `/** Validates for-await and default import lowering. */
import ${defSym} from "./dep.ts";
export const drain = async (stream: AsyncIterable<string>): Promise<string[]> => {
  const out: string[] = [];
  for await (const ${itemVar} of stream) {
    out.push(${itemVar});
  }
  return out.length >= 0 ? out : [String(${defSym})];
};
`;
      const { spec, warnings } = liftTypeScriptToSpec(cleanSource, {
        moduleName: `for-await-${modSlug}`,
        targetPath: `packages/metrics/src/for-await-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      const verified = verifyLiftedSpec(
        spec,
        `specs/metrics/for-await-${modSlug}.lion.json`
      );
      expect(verified.errors).toEqual([]);
      expect(verified.ok).toBe(true);
      const emitted = verified.emitted ?? "";
      expect(emitted).toContain(`import ${defSym} from "./dep.ts";`);
      expect(emitted).toContain(`for await (const ${itemVar} of stream)`);

      const getterSource =
        "export const withGetter = () => ({ get val() { return 1; } });\n";
      const getterRes = liftTypeScriptToSpec(getterSource, {
        moduleName: `getter-ok-${modSlug}`,
        targetPath: `packages/metrics/src/getter-ok-${modSlug}.ts`,
      });
      expect(getterRes.warnings).toEqual([]);
      const getterVerified = verifyLiftedSpec(
        getterRes.spec,
        `specs/metrics/getter-ok-${modSlug}.lion.json`
      );
      expect(getterVerified.ok).toBe(true);
      expect(getterVerified.emitted ?? "").toContain("get val()");

      const setterSource =
        "export const withSetter = () => ({ set val(_v: number) {} });\n";
      const setterRes = liftTypeScriptToSpec(setterSource, {
        moduleName: `setter-warn-${modSlug}`,
        targetPath: `packages/metrics/src/setter-warn-${modSlug}.ts`,
      });
      expect(
        setterRes.warnings.some((w) =>
          w.includes("Unsupported object literal accessor/method skipped")
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "spec-lift lifts top-level statements into spec.statements and emits a warning instead of silently corrupting top-level destructuring declarations",
    {
      fnName: identArb,
      modSlug: identArb,
      useDestructuring: Arbitrary.schema(Schema.Boolean),
    },
    ({ fnName, modSlug, useDestructuring }) => {
      const stmtSource = `
export const ${fnName} = (x: number): number => x + 1;
if (${fnName}(1) > 1) {
  console.log(${fnName}(2));
}
`;
      const stmtRes = liftTypeScriptToSpec(stmtSource, {
        moduleName: `top-stmt-${modSlug}`,
        targetPath: `packages/metrics/src/top-stmt-${modSlug}.ts`,
      });
      expect(stmtRes.warnings).toEqual([]);
      expect((stmtRes.spec.statements ?? []).length).toBe(1);
      const verified = verifyLiftedSpec(
        stmtRes.spec,
        `specs/metrics/top-stmt-${modSlug}.lion.json`
      );
      expect(verified.ok).toBe(true);
      expect(verified.emitted ?? "").toContain(`if (${fnName}(1) > 1)`);

      if (useDestructuring) {
        const destrSource =
          "const { a } = { a: 1 };\nexport const read = () => a;\n";
        const destrRes = liftTypeScriptToSpec(destrSource, {
          moduleName: `top-destr-${modSlug}`,
          targetPath: `packages/metrics/src/top-destr-${modSlug}.ts`,
        });
        expect(
          destrRes.warnings.some((w) =>
            w.includes("Skipped top-level destructuring declaration")
          )
        ).toBe(true);
      }
    },
    OPTIONS
  );
});
