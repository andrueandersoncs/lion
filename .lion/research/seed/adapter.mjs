// GF.SEED. These modules are charged as TypeScript, including every
// contract and operator. Grammar checks use the same public contracts.
// The earlier statement emitter has no remaining importers.
export function adapter() {
  return {
    "packages/metrics/src/extract-ts-barrel.ts": contracts,
    "packages/metrics/src/extract-ts-core.ts": binding + grammar,
    "packages/metrics/src/seed.d.mts": signature,
  };
}

// Contract for interpreting the pinned compiler definition only.
const signature = `import type { LionModuleSpec, TheoremVerificationSummary } from "./extract-ts-barrel.ts";

export function interpret(compiler: unknown): {
  emitModuleRaw: (
    spec: LionModuleSpec,
    specRelPath: string,
    theorems: readonly TheoremVerificationSummary[]
  ) => string;
};
`;

const binding = `import compiler from "../../../specs/lion-compiler.lion.json" with { type: "json" };
import { interpret } from "./seed.mjs";

export type {
  LionBarrelEntrySpec,
  LionModuleSpec,
  LionParamSpec,
  LionTheoremSpec,
  TheoremVerificationSummary,
} from "./extract-ts-barrel.ts";

export const emitModuleRaw = interpret(compiler).emitModuleRaw;

`;

// Retain the verification inputs intact. Neither proof definitions nor the
// tier policy are supplied by the self-hosted compiler.
const contracts = `export interface LionBarrelEntrySpec {
  readonly export?: string;
  readonly from: string;
  readonly key?: string;
  readonly reExportNames?: readonly string[];
  readonly reExportTypeNames?: readonly string[];
  readonly registry?: string;
}

export interface LionBarrelRegistrySpec {
  readonly doc?: string;
  readonly kind: "array" | "record";
  readonly name: string;
  readonly type?: string;
}

export interface LionBarrelSpec {
  readonly entries?: readonly LionBarrelEntrySpec[];
  readonly registries?: readonly LionBarrelRegistrySpec[];
}

export interface LionRegisterInSpec extends Omit<LionBarrelEntrySpec, "from"> {
  readonly barrel: string;
}

export interface LionImportSpec {
  readonly defaultName?: string;
  readonly from: string;
  readonly fromSpec?: string;
  readonly lionAliases?: Readonly<Record<string, string>>;
  readonly names?: readonly string[];
  readonly typeNames?: readonly string[];
}

export interface LionConstantSpec {
  readonly afterFunctions?: boolean;
  readonly doc?: string;
  readonly export?: boolean;
  readonly mutable?: boolean;
  readonly name: string;
  readonly numericMode?: "bigint" | "number";
  readonly runtimeOnly?: boolean;
  readonly type?: string;
  readonly value?: unknown;
}

export type LionParamSpec =
  | readonly [string, string]
  | readonly [string, string, unknown];

export interface LionFunctionSpec {
  readonly async?: boolean;
  readonly body: unknown;
  readonly doc?: string;
  readonly export?: boolean;
  readonly functionDecl?: boolean;
  readonly generator?: boolean;
  readonly localNames?: readonly string[];
  readonly name: string;
  readonly nullAsUndefined?: boolean;
  readonly numericMode?: "bigint" | "number";
  readonly params: readonly LionParamSpec[];
  readonly returns: string;
  readonly runtimeOnly?: boolean;
  readonly typeParams?: string;
}

export interface LionClassFieldSpec {
  readonly doc?: string;
  readonly init?: unknown;
  readonly modifiers?: string;
  readonly name: string;
  readonly optional?: boolean;
  readonly type?: string;
}

export interface LionClassMethodSpec {
  readonly async?: boolean;
  readonly body: unknown;
  readonly doc?: string;
  readonly generator?: boolean;
  readonly kind?: "constructor" | "get" | "method" | "set";
  readonly localNames?: readonly string[];
  readonly modifiers?: string;
  readonly name: string;
  readonly params: readonly LionParamSpec[];
  readonly returns?: string;
  readonly typeParams?: string;
}

export interface LionClassSpec {
  readonly abstract?: boolean;
  readonly afterFunctions?: boolean;
  readonly doc?: string;
  readonly export?: boolean;
  readonly extends?: string;
  readonly fields?: readonly LionClassFieldSpec[];
  readonly implements?: string;
  readonly methods?: readonly LionClassMethodSpec[];
  readonly name: string;
  readonly typeParams?: string;
}

export interface LionTheoremSpec {
  readonly goal?: unknown;
  readonly kind?: "calc" | "invariant" | "prove";
  readonly name: string;
  readonly spec?: unknown;
}

export interface LionReExportSpec {
  readonly from: string;
  readonly names?: readonly string[];
  readonly typeNames?: readonly string[];
}

export interface LionModuleSpec {
  readonly barrel?: LionBarrelSpec;
  readonly classes?: readonly LionClassSpec[];
  readonly constants?: readonly LionConstantSpec[];
  readonly description: string;
  readonly dynamicTypes?: boolean;
  readonly exportNames?: readonly string[];
  readonly fileDirectives?: readonly string[];
  readonly functions: readonly LionFunctionSpec[];
  readonly imports?: readonly LionImportSpec[];
  readonly interfaces?: Readonly<Record<string, string>>;
  readonly module: string;
  readonly numericMode?: "bigint" | "number";
  readonly reExports?: readonly LionReExportSpec[];
  readonly registerIn?: readonly LionRegisterInSpec[];
  readonly statements?: readonly unknown[];
  readonly target: string;
  readonly theorems: readonly LionTheoremSpec[];
  readonly tier?: "verified-kernel" | "compiled-module";
  readonly types?: Readonly<Record<string, string>>;
}

export interface TheoremVerificationSummary {
  readonly error?: string;
  readonly kind: "calc" | "invariant" | "prove";
  readonly name: string;
  readonly proofValid: boolean;
  readonly proved: boolean;
  readonly trivial?: boolean;
  readonly vacuous?: boolean;
}

export const specTierOf = (
  spec: LionModuleSpec
): "verified-kernel" | "compiled-module" => {
  const tier = (spec as { readonly tier?: unknown }).tier;
  if (tier === "verified-kernel" || tier === "compiled-module") {
    return tier;
  }
  return (spec.functions ?? []).some((fn) => fn.runtimeOnly === true)
    ? "compiled-module"
    : "verified-kernel";
};

/** Builds the Lion definitions available to proof verification. */
export const definitionsForSpec = (
  spec: LionModuleSpec
): readonly unknown[] => {
  const fnDefs = spec.functions
    .filter((fn) => fn.runtimeOnly !== true)
    .map((fn) => [
      "define",
      fn.name,
      [
        "lambda",
        fn.params.map(([p]) => (p.endsWith("?") ? p.slice(0, -1) : p)),
        fn.body,
      ],
    ]);
  const constDefs = (spec.constants ?? [])
    .filter((c) => c.runtimeOnly !== true)
    .map((c) => ["define", c.name, c.value]);
  return [...fnDefs, ...constDefs];
};
`;

// The validator distinguishes the auxiliary operator family. List every
// operator once so that the full cost of this data remains visible.
const grammar = `const STATEMENT_FORMS: ReadonlySet<string> = new Set([
  "if",
  "while",
  "for",
  "for-of",
  "for-await",
  "for-range",
  "switch",
  "try",
  "try-finally",
  "throw",
  "return",
  "set!",
  "set-prop!",
  "set-index!",
]);

export const STATEMENT_ONLY_FORMS: ReadonlySet<string> = new Set([
  ...[...STATEMENT_FORMS].filter((f) => f !== "if"),
  "assign",
  "block",
  "break",
  "continue",
  "define",
  "define-destr",
  "let",
  "let-decl",
  "let-destr",
  "stmt",
]);

const EXTRA_SLASH_OPERATORS: readonly string[] = [
  "array/pop!",
  "array/push!",
  "array/set!",
  "array/sort-by",
  "bigint/from",
  "effect/fail",
  "effect/flatMap",
  "effect/forEach",
  "effect/gen",
  "effect/gen-self",
  "effect/map",
  "effect/succeed",
  "effect/suspend",
  "effect/sync",
  "effect/try",
  "effect/void",
  "func/raise",
  "map/clear!",
  "map/delete!",
  "map/entries",
  "map/from",
  "map/get",
  "map/has?",
  "map/keys",
  "map/new",
  "map/set!",
  "map/size",
  "map/values",
  "number/fromBigint",
  "number/isFinite",
  "number/isSafeInteger",
  "object/spread",
  "set/add!",
  "set/delete!",
  "set/from",
  "set/has?",
  "set/new",
  "set/size",
  "set/values",
  "ts/async-lambda",
  "ts/await",
  "ts/bigint",
  "ts/call",
  "ts/call-t",
  "ts/fn",
  "ts/gen",
  "ts/inst",
  "ts/opt-call",
  "ts/opt-index",
  "ts/opt-mcall",
  "ts/satisfies",
  "weakmap/new",
];

interface SpecDialectTable {
  readonly controlFlowHeads: ReadonlySet<string>;
  readonly extraSlashOperators: readonly string[];
  readonly functionBoundaryHeads: ReadonlySet<string>;
  readonly hyphenatedSpecHeads: readonly string[];
  readonly skipSpecHeads: ReadonlySet<string>;
  readonly statementForms: ReadonlySet<string>;
  readonly statementOnlyForms: ReadonlySet<string>;
  readonly validSymbolicSpecHeads: ReadonlySet<string>;
}

export const SPEC_DIALECT_TABLE: SpecDialectTable = {
  controlFlowHeads: new Set(["break", "continue", "return"]),
  extraSlashOperators: EXTRA_SLASH_OPERATORS,
  functionBoundaryHeads: new Set([
    "effect/gen",
    "effect/gen-self",
    "lambda",
    "ts/async-lambda",
    "ts/fn",
    "ts/gen",
  ]),
  hyphenatedSpecHeads: [
    "define-destr",
    "for-of",
    "for-await",
    "for-range",
    "in-op",
    "let-decl",
    "let-destr",
    "set-index!",
    "set-prop!",
  ],
  skipSpecHeads: new Set([
    "global",
    "null",
    "quote",
    "raw",
    "regex",
    "ts/bigint",
    "undefined",
  ]),
  statementForms: STATEMENT_FORMS,
  statementOnlyForms: STATEMENT_ONLY_FORMS,
  validSymbolicSpecHeads: new Set([
    "!=",
    ".",
    ".call",
    "=",
    "?.",
    "??",
    "define-destr",
    "for-of",
    "for-range",
    "in-op",
    "let-decl",
    "let-destr",
    "set!",
    "set-index!",
    "set-prop!",
    "yield*",
  ]),
};

export const SUPPORTED_SPEC_OPERATORS: readonly string[] = [
  ...EXTRA_SLASH_OPERATORS,
  "array/at",
  "array/concat",
  "array/every?",
  "array/filter",
  "array/find",
  "array/flat-map",
  "array/head",
  "array/includes?",
  "array/indexOf",
  "array/length",
  "array/make",
  "array/map",
  "array/reduce",
  "array/reverse",
  "array/slice",
  "array/some?",
  "array/sort",
  "array/tail",
  "bit/and",
  "bit/not",
  "bit/or",
  "bit/shl",
  "bit/shr",
  "bit/ushr",
  "bit/xor",
  "boolean/and",
  "boolean/equals?",
  "boolean/not",
  "boolean/or",
  "boolean/xor",
  "number/absolute",
  "number/add",
  "number/ceiling",
  "number/divide",
  "number/equals?",
  "number/floor",
  "number/fromString",
  "number/greaterThan",
  "number/greaterThanOrEqualTo",
  "number/lessThan",
  "number/lessThanOrEqualTo",
  "number/max",
  "number/min",
  "number/multiply",
  "number/negate",
  "number/power",
  "number/remainder",
  "number/round",
  "number/subtract",
  "number/toString",
  "object/entries",
  "object/fromEntries",
  "object/get",
  "object/has?",
  "object/json-parse",
  "object/json-stringify",
  "object/keys",
  "object/merge",
  "object/remove",
  "object/set",
  "object/values",
  "string/chars",
  "string/concat",
  "string/endsWith",
  "string/equals?",
  "string/greaterThan",
  "string/greaterThanOrEqualTo",
  "string/includes",
  "string/indexOf",
  "string/join",
  "string/length",
  "string/lessThan",
  "string/lessThanOrEqualTo",
  "string/replaceAll",
  "string/slice",
  "string/split",
  "string/startsWith",
  "string/toLowerCase",
  "string/toUpperCase",
  "string/trim",
  "value/array?",
  "value/boolean?",
  "value/equals?",
  "value/function?",
  "value/integer?",
  "value/null?",
  "value/number?",
  "value/object?",
  "value/string?",
  "value/undefined?",
].sort();
`;
