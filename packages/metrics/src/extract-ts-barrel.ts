/**
 * Stage-0 pure spec type definitions, JSDoc escaping, import/header/type-decl
 * emitters, and static ESM barrel/registry synthesis (zero I/O, zero spec
 * self-dependency; mirrors `specs/lion-compiler.lion.json`).
 */

export const groupThousands = (digits: string): string => {
  if (digits.length <= 3) {
    return digits;
  }
  const split = digits.length - 3;
  return `${groupThousands(digits.slice(0, split))}_${digits.slice(split)}`;
};

export const stripOuterParens = (ts: string): string => {
  if (!(ts.startsWith("(") && ts.endsWith(")"))) {
    return ts;
  }
  let depth = 0;
  for (let i = 0; i < ts.length - 1; i += 1) {
    if (ts[i] === "(") {
      depth += 1;
    } else if (ts[i] === ")") {
      depth -= 1;
      if (depth === 0) {
        return ts;
      }
    }
  }
  return ts.slice(1, -1);
};

export interface LionBarrelEntrySpec {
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

const GROUNDING_ALIAS_RE = /\s+as\s+/;

const REFLEXIVE_EQ_OPS: ReadonlySet<string> = new Set([
  "=",
  "value/equals?",
  "number/equals?",
  "string/equals?",
]);

/** Collects callable function names and bare constant names belonging to a spec or its imports. */
export const collectSpecGroundingSymbols = (spec: {
  readonly constants?: readonly { readonly name: string }[];
  readonly functions?: readonly { readonly name: string }[];
  readonly imports?: readonly {
    readonly lionAliases?: Readonly<Record<string, string>>;
    readonly names?: readonly string[];
  }[];
}): {
  readonly consts: ReadonlySet<string>;
  readonly fns: ReadonlySet<string>;
} => {
  const fns = new Set<string>();
  const consts = new Set<string>();
  for (const fn of spec.functions ?? []) {
    fns.add(fn.name);
  }
  for (const c of spec.constants ?? []) {
    consts.add(c.name);
  }
  for (const imp of spec.imports ?? []) {
    for (const alias of Object.keys(imp.lionAliases ?? {})) {
      fns.add(alias);
    }
    for (const raw of imp.names ?? []) {
      if (typeof raw === "string") {
        const parts = raw.split(GROUNDING_ALIAS_RE);
        const local = (parts.at(-1) ?? raw).trim();
        if (local.length > 0) {
          fns.add(local);
        }
      }
    }
  }
  return { consts, fns };
};

/** True when a Lion theorem AST invokes at least one spec/imported function in AST operator position `[fn, ...]` or references a spec constant as an unquoted identifier (skipping `quote` subtrees). */
export const specTheoremCallsAnySymbol = (
  node: unknown,
  fns: ReadonlySet<string>,
  consts: ReadonlySet<string>
): boolean => {
  if (typeof node === "string") {
    return consts.has(node);
  }
  if (Array.isArray(node)) {
    if (node.length === 0 || node[0] === "quote") {
      return false;
    }
    if (typeof node[0] === "string" && fns.has(node[0])) {
      return true;
    }
    return node.some(
      (child, idx) => idx > 0 && specTheoremCallsAnySymbol(child, fns, consts)
    );
  }
  if (typeof node === "object" && node !== null) {
    return Object.values(node).some((val) =>
      specTheoremCallsAnySymbol(val, fns, consts)
    );
  }
  return false;
};

/** True when a theorem AST asserts a pre-evaluation syntactic reflexivity tautology (`["=", X, X]`) as its negated/consequent conclusion. */
export const hasSyntacticReflexiveTautology = (node: unknown): boolean => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "quote") {
    return false;
  }
  const head = node[0];
  if (
    typeof head === "string" &&
    REFLEXIVE_EQ_OPS.has(head) &&
    node.length === 3
  ) {
    return JSON.stringify(node[1]) === JSON.stringify(node[2]);
  }
  if (head === "not" && node.length === 2) {
    return hasSyntacticReflexiveTautology(node[1]);
  }
  if (head === "forall" && node.length === 3) {
    return hasSyntacticReflexiveTautology(node[2]);
  }
  if (head === "implies" && node.length === 3) {
    return hasSyntacticReflexiveTautology(node[2]);
  }
  if (head === "exists" && node.length === 3) {
    return hasSyntacticReflexiveTautology(node[2]);
  }
  if (head === "and" && node.length > 1) {
    const parts = node.slice(1);
    const negs = parts.filter(
      (p) => Array.isArray(p) && p[0] === "not" && p.length === 2
    );
    if (negs.length > 0) {
      return negs.every(hasSyntacticReflexiveTautology);
    }
  }
  return false;
};

export interface CompileEnv {
  readonly dynamicTypes?: boolean;
  readonly fnParamTypes?: Readonly<Record<string, readonly string[]>>;
  readonly fnReturns?: Readonly<Record<string, string>>;
  readonly imported: ReadonlySet<string>;
  readonly locals: ReadonlySet<string>;
  readonly nullAsUndefined: boolean;
  readonly numericMode: "bigint" | "number";
  readonly paramTypes?: Readonly<Record<string, string>>;
  readonly returnAsNumber?: boolean;
  readonly returnType?: string;
  readonly siblings: ReadonlySet<string>;
}

export interface EmittedBarrelSections {
  readonly imports: readonly string[];
  readonly reExports: readonly string[];
  readonly registries: readonly string[];
}

/** Escapes comment-closing sequences in emitted JSDoc text so globs never break TS parsing. */
export const escapeJsDoc = (text: string): string =>
  text.replaceAll("*/", "*\\/");

export const importLocalName = (spec: string): string => {
  const at = spec.indexOf(" as ");
  return at >= 0 ? spec.slice(at + 4) : spec;
};

export const compareImportKey = (a: string, b: string): number => {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  if (al !== bl) {
    return al < bl ? -1 : 1;
  }
  if (a !== b) {
    return a < b ? -1 : 1;
  }
  return 0;
};

const emitImportOrExportLine = (
  keyword: "import" | "export",
  imp: LionImportSpec | LionReExportSpec
): string => {
  const defaultName =
    keyword === "import" ? (imp as LionImportSpec).defaultName : undefined;
  const valueNames = imp.names ?? [];
  const typeNames = imp.typeNames ?? [];
  if (defaultName && valueNames.length === 0 && typeNames.length === 0) {
    return `${keyword} ${defaultName} from ${JSON.stringify(imp.from)};`;
  }
  if (!defaultName && valueNames.length === 0 && typeNames.length === 0) {
    // A side-effect import: bundlers drop `import {  } from "x"`.
    return `${keyword} ${JSON.stringify(imp.from)};`;
  }
  if (!defaultName && valueNames.length === 0 && typeNames.length > 0) {
    const sortedTypes = [...typeNames].sort(compareImportKey);
    return `${keyword} type { ${sortedTypes.join(", ")} } from ${JSON.stringify(imp.from)};`;
  }
  const entries = [
    ...valueNames.map((n) => ({ key: n, text: n })),
    ...typeNames.map((t) => ({ key: t, text: `type ${t}` })),
  ].sort((a, b) => compareImportKey(a.key, b.key));
  const prefix = defaultName ? `${defaultName}, ` : "";
  return `${keyword} ${prefix}{ ${entries.map((e) => e.text).join(", ")} } from ${JSON.stringify(imp.from)};`;
};

export const emitImportLine = (imp: LionImportSpec): string =>
  emitImportOrExportLine("import", imp);

export const emitReExportLine = (re: LionReExportSpec): string =>
  emitImportOrExportLine("export", re);

export const collectImportedSet = (
  imports: readonly LionImportSpec[] | undefined
): ReadonlySet<string> => {
  const imported = new Set<string>();
  for (const imp of imports ?? []) {
    if (imp.defaultName) {
      imported.add(imp.defaultName);
    }
    for (const name of imp.names ?? []) {
      imported.add(importLocalName(name));
    }
  }
  return imported;
};

export const emitModuleHeader = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[]
): string => {
  const theoremLines = theorems.map(
    (t) =>
      ` * - [${t.kind}] ${escapeJsDoc(t.name)} (proved: ${t.proved}, proof/valid?: ${t.proofValid})`
  );
  return [
    `// Generated from ${specRelPath} by \`bun run extract\`. Do not edit by hand.`,
    ...(spec.fileDirectives ?? []),
    "/**",
    ` * ${escapeJsDoc(spec.description)}`,
    " *",
    " * Formally verified in Lion (`proof/valid?` = true):",
    ...theoremLines,
    " */",
  ].join("\n");
};

export const emitTypeDeclBlocks = (spec: LionModuleSpec): readonly string[] => {
  const interfaceBlocks = Object.entries(spec.interfaces ?? {}).map(
    ([name, body]) =>
      name.startsWith("private:")
        ? `interface ${name.slice(8)} ${body}`
        : `export interface ${name} ${body}`
  );
  const typeBlocks = Object.entries(spec.types ?? {}).map(([name, def]) =>
    name.startsWith("private:")
      ? `type ${name.slice(8)} = ${def};`
      : `export type ${name} = ${def};`
  );
  return [...interfaceBlocks, ...typeBlocks];
};

/** Resolves a spec's declared or inferred tier (`verified-kernel` vs `compiled-module`). */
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

/** Builds Lion `define` forms for every non-runtimeOnly function and constant in `spec`. */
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

export const barrelEntryKey = (entry: LionBarrelEntrySpec): string =>
  `${entry.from}\u0000${entry.registry ?? ""}\u0000${entry.key ?? ""}\u0000${entry.export ?? ""}`;

export const emitBarrel = (
  barrel: LionBarrelSpec | undefined,
  helpers: {
    readonly compareKey: (a: string, b: string) => number;
    readonly emitImport: (imp: {
      readonly from: string;
      readonly names?: readonly string[];
    }) => string;
    readonly emitReExport: (re: {
      readonly from: string;
      readonly names?: readonly string[];
      readonly typeNames?: readonly string[];
    }) => string;
  }
): EmittedBarrelSections => {
  if (barrel === undefined) {
    return { imports: [], reExports: [], registries: [] };
  }
  const sorted = [...(barrel.entries ?? [])].sort((a, b) =>
    helpers.compareKey(barrelEntryKey(a), barrelEntryKey(b))
  );
  const regEntries = sorted
    .filter((e) => (e.export ?? "").length > 0 && (e.registry ?? "").length > 0)
    .map((entry, idx) => ({ alias: `__barrel_${idx}`, entry }));
  const imports = regEntries.map(({ alias, entry }) =>
    helpers.emitImport({
      from: entry.from,
      names: [`${entry.export} as ${alias}`],
    })
  );
  const reExports = sorted
    .filter(
      (e) =>
        (e.reExportNames?.length ?? 0) + (e.reExportTypeNames?.length ?? 0) > 0
    )
    .map((e) =>
      helpers.emitReExport({
        from: e.from,
        names: e.reExportNames ?? [],
        typeNames: e.reExportTypeNames ?? [],
      })
    );
  const registries = (barrel.registries ?? []).map((reg) => {
    const matched = regEntries.filter(
      ({ entry }) => entry.registry === reg.name
    );
    const doc = reg.doc ? `/** ${escapeJsDoc(reg.doc)} */\n` : "";
    const typeAnn = reg.type ? `: ${reg.type}` : "";
    if (reg.kind === "record") {
      const body = matched
        .map(
          ({ alias, entry }) =>
            `${JSON.stringify(entry.key ?? entry.export ?? "")}: ${alias}`
        )
        .join(", ");
      const obj = body.length > 0 ? `{ ${body} }` : "{}";
      return `${doc}export const ${reg.name}${typeAnn} = ${obj};`;
    }
    const items = matched.map(({ alias }) => alias).join(", ");
    return `${doc}export const ${reg.name}${typeAnn} = [${items}];`;
  });
  return { imports, reExports, registries };
};

export const BINARY_OPS: Readonly<Record<string, string>> = {
  "=": "===",
  "!=": "!==",
  "bit/and": "&",
  "bit/or": "|",
  "bit/shl": "<<",
  "bit/shr": ">>",
  "bit/ushr": ">>>",
  "bit/xor": "^",
  "boolean/equals?": "===",
  "number/add": "+",
  "number/divide": "/",
  "number/equals?": "===",
  "number/greaterThan": ">",
  "number/greaterThanOrEqualTo": ">=",
  "number/lessThan": "<",
  "number/lessThanOrEqualTo": "<=",
  "number/multiply": "*",
  "number/remainder": "%",
  "number/subtract": "-",
  "string/equals?": "===",
  "string/greaterThan": ">",
  "string/greaterThanOrEqualTo": ">=",
  "string/lessThan": "<",
  "string/lessThanOrEqualTo": "<=",
  "value/equals?": "===",
};

export const STATEMENT_FORMS: ReadonlySet<string> = new Set([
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

export const compileNumberLiteral = (
  value: number,
  env: CompileEnv
): string => {
  if (env.numericMode === "bigint" && Number.isInteger(value)) {
    return `${value}n`;
  }
  if (
    Number.isInteger(value) &&
    Math.abs(value) >= 10_000 &&
    Math.abs(value) < 1_000_000_000_000_000
  ) {
    const sign = value < 0 ? "-" : "";
    return `${sign}${groupThousands(String(Math.abs(value)))}`;
  }
  return JSON.stringify(value);
};

export const compileLiteral = (value: unknown, env: CompileEnv): string => {
  if (value === null) {
    return env.nullAsUndefined ? "undefined" : "null";
  }
  if (typeof value === "number") {
    return compileNumberLiteral(value, env);
  }
  return JSON.stringify(value);
};

export const emitCompoundAssign = (lhs: string, rhs: string): string => {
  for (const op of ["+", "-", "*", "/", "%", "??", "||", "&&"]) {
    const prefix = `${lhs} ${op} `;
    if (rhs.startsWith(prefix)) {
      return `${lhs} ${op}= ${rhs.slice(prefix.length)};`;
    }
  }
  return `${lhs} = ${rhs};`;
};

/** Canonical set of all statement-only Lion spec forms (invalid in expression position). */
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

export const EXTRA_SLASH_OPERATORS: readonly string[] =
  "array/pop! array/push! array/set! array/sort-by bigint/from effect/fail effect/flatMap effect/forEach effect/gen effect/gen-self effect/map effect/succeed effect/suspend effect/sync effect/try effect/void func/raise map/clear! map/delete! map/entries map/from map/get map/has? map/keys map/new map/set! map/size map/values number/fromBigint number/isFinite number/isSafeInteger object/spread set/add! set/delete! set/from set/has? set/new set/size set/values ts/async-lambda ts/await ts/bigint ts/call ts/call-t ts/fn ts/gen ts/inst ts/opt-call ts/opt-index ts/opt-mcall ts/satisfies weakmap/new".split(
    " "
  );

export interface SpecDialectTable {
  readonly controlFlowHeads: ReadonlySet<string>;
  readonly extraSlashOperators: readonly string[];
  readonly functionBoundaryHeads: ReadonlySet<string>;
  readonly hyphenatedSpecHeads: readonly string[];
  readonly skipSpecHeads: ReadonlySet<string>;
  readonly statementForms: ReadonlySet<string>;
  readonly statementOnlyForms: ReadonlySet<string>;
  readonly validSymbolicSpecHeads: ReadonlySet<string>;
}

/** Stage-0-safe single source of truth for Lion spec dialect head and operator tables. */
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

export const escapeTemplateChunk = (s: string): string =>
  s
    .replaceAll("\\", "\\\\")
    .replaceAll("`", "\\`")
    .replaceAll("${", "\\${")
    .replaceAll("\u0000", "\\u0000")
    .replaceAll("\r", "\\r")
    .replaceAll("\n", "\\n");

export const isKnownIdent = (name: string, env: CompileEnv): boolean =>
  env.locals.has(name) || env.siblings.has(name) || env.imported.has(name);

const DIGIT_CHARS = "0123456789";

export const isNumberLitStr = (text: string): boolean => {
  const digits = text.startsWith("-") ? text.slice(1) : text;
  return (
    digits.length > 0 &&
    Array.from(digits).every((ch) => DIGIT_CHARS.includes(ch))
  );
};

export const isSimpleStrLit = (text: string): boolean =>
  text.length >= 2 &&
  text.startsWith('"') &&
  text.endsWith('"') &&
  !text.slice(1, -1).includes('"');

export const alreadyTypedAs = (ts: string, ty: string): boolean => {
  if (ty === "boolean") {
    return (
      ts === "true" ||
      ts === "false" ||
      ts.startsWith("Array.isArray(") ||
      ts.startsWith("Object.hasOwn(") ||
      ts.startsWith("Number.isInteger(") ||
      ts.startsWith("(typeof (") ||
      ts.startsWith("!(")
    );
  }
  if (ty === "number") {
    return (
      isNumberLitStr(ts) ||
      ts.endsWith(".length") ||
      ts.startsWith("Math.") ||
      ts.startsWith("Number(")
    );
  }
  if (ty === "string") {
    return (
      isSimpleStrLit(ts) ||
      (ts.length >= 2 && ts.startsWith("`") && ts.endsWith("`")) ||
      ts.startsWith("String(") ||
      ts.startsWith("JSON.stringify(")
    );
  }
  if (ty === "readonly unknown[]") {
    return (
      ts.startsWith("Object.keys(") ||
      ts.startsWith("Object.values(") ||
      ts.startsWith("Object.entries(") ||
      ts.startsWith("Array.from(")
    );
  }
  return false;
};

export const paramMatchesType = (
  ts: string,
  ty: string,
  env: CompileEnv
): boolean => {
  const pTy = env.paramTypes?.[ts];
  if (pTy === undefined) {
    return false;
  }
  return (
    pTy === ty ||
    (ty === "readonly unknown[]" && pTy.endsWith("[]")) ||
    (ty === "Record<string, unknown>" &&
      pTy === "Readonly<Record<string, unknown>>")
  );
};

export const asDyn = (ts: string, type: string, env: CompileEnv): string =>
  env.dynamicTypes === true &&
  !alreadyTypedAs(ts, type) &&
  !paramMatchesType(ts, type, env)
    ? `(${ts} as unknown as ${type})`
    : ts;

const HEAD_RETURN_TYPES: Readonly<Record<string, string>> = {
  "!=": "boolean",
  "<": "boolean",
  "<=": "boolean",
  "=": "boolean",
  ">": "boolean",
  ">=": "boolean",
  "array/concat": "readonly unknown[]",
  "array/every?": "boolean",
  "array/filter": "readonly unknown[]",
  "array/flat-map": "readonly unknown[]",
  "array/includes?": "boolean",
  "array/indexOf": "number",
  "array/length": "number",
  "array/make": "readonly unknown[]",
  "array/map": "readonly unknown[]",
  "array/slice": "readonly unknown[]",
  "array/some?": "boolean",
  "array/sort": "readonly unknown[]",
  "boolean/equals?": "boolean",
  "boolean/not": "boolean",
  "boolean/xor": "boolean",
  not: "boolean",
  "number/absolute": "num",
  "number/add": "num",
  "number/ceiling": "num",
  "number/divide": "num",
  "number/equals?": "boolean",
  "number/floor": "num",
  "number/fromString": "number",
  "number/greaterThan": "boolean",
  "number/greaterThanOrEqualTo": "boolean",
  "number/lessThan": "boolean",
  "number/lessThanOrEqualTo": "boolean",
  "number/max": "num",
  "number/min": "num",
  "number/multiply": "num",
  "number/negate": "num",
  "number/power": "num",
  "number/remainder": "num",
  "number/round": "num",
  "number/subtract": "num",
  "number/toString": "string",
  "object/entries": "readonly unknown[]",
  "object/fromEntries": "Record<string, unknown>",
  "object/has?": "boolean",
  "object/json-stringify": "string",
  "object/keys": "readonly unknown[]",
  "object/merge": "Record<string, unknown>",
  "object/remove": "Record<string, unknown>",
  "object/set": "Record<string, unknown>",
  "object/values": "readonly unknown[]",
  "string/chars": "readonly unknown[]",
  "string/concat": "string",
  "string/endsWith": "boolean",
  "string/equals?": "boolean",
  "string/greaterThan": "boolean",
  "string/greaterThanOrEqualTo": "boolean",
  "string/includes": "boolean",
  "string/indexOf": "number",
  "string/join": "string",
  "string/length": "number",
  "string/lessThan": "boolean",
  "string/lessThanOrEqualTo": "boolean",
  "string/replaceAll": "string",
  "string/slice": "string",
  "string/split": "readonly unknown[]",
  "string/startsWith": "boolean",
  "string/toLowerCase": "string",
  "string/toUpperCase": "string",
  "string/trim": "string",
  "value/array?": "boolean",
  "value/boolean?": "boolean",
  "value/equals?": "boolean",
  "value/function?": "boolean",
  "value/integer?": "boolean",
  "value/null?": "boolean",
  "value/number?": "boolean",
  "value/object?": "boolean",
  "value/string?": "boolean",
  "value/undefined?": "boolean",
};

const inferCallbackReturn = (fnTy: string): string | undefined => {
  if (fnTy.endsWith(") => boolean")) {
    return "boolean";
  }
  if (fnTy.endsWith(") => string")) {
    return "string";
  }
  if (fnTy.endsWith(") => number")) {
    return "number";
  }
  return undefined;
};

const inferCondType = (
  clauses: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  const last = clauses.at(-1);
  if (
    clauses.length === 0 ||
    !Array.isArray(last) ||
    last[0] !== "else" ||
    !Array.isArray(clauses[0])
  ) {
    return undefined;
  }
  const firstTy = inferExprType(clauses[0][1], env);
  return firstTy !== undefined &&
    clauses.every(
      (c) => Array.isArray(c) && inferExprType(c[1], env) === firstTy
    )
    ? firstTy
    : undefined;
};

const inferCallType = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  if (head === "quote") {
    if (typeof args[0] === "string") {
      return "string";
    }
    return typeof args[0] === "boolean" ? "boolean" : undefined;
  }
  if (
    head === "and" ||
    head === "or" ||
    head === "boolean/and" ||
    head === "boolean/or"
  ) {
    return args.every((a) => inferExprType(a, env) === "boolean")
      ? "boolean"
      : undefined;
  }
  if (head === "cond") {
    return inferCondType(args, env);
  }
  const direct = HEAD_RETURN_TYPES[head];
  if (direct !== undefined) {
    if (direct === "num") {
      return env.numericMode === "bigint" ? "bigint" : "number";
    }
    return direct;
  }
  const sibRet = env.fnReturns?.[head];
  if (sibRet !== undefined) {
    return sibRet;
  }
  const pTy = env.paramTypes?.[head];
  return pTy === undefined ? undefined : inferCallbackReturn(pTy);
};

export const inferExprType = (
  expr: unknown,
  env: CompileEnv
): string | undefined => {
  if (expr === null) {
    return env.nullAsUndefined ? "undefined" : "null";
  }
  if (typeof expr === "boolean") {
    return "boolean";
  }
  if (typeof expr === "number") {
    return env.numericMode === "bigint" ? "bigint" : "number";
  }
  if (typeof expr === "string") {
    return isKnownIdent(expr, env) ? env.paramTypes?.[expr] : "string";
  }
  if (Array.isArray(expr) && expr.length > 0 && typeof expr[0] === "string") {
    return inferCallType(expr[0], expr.slice(1), env);
  }
  return undefined;
};

export const returnTypeMatches = (inferred: string, target: string): boolean =>
  inferred === target ||
  target === `${inferred} | undefined` ||
  (inferred === "undefined" && target.endsWith(" | undefined"));

const BIGINT_LIT_REGEX = /^-?\d+n$/;

const isAtomicReturnOfType = (exprTs: string, returnType: string): boolean =>
  (returnType === "boolean" && (exprTs === "true" || exprTs === "false")) ||
  (returnType === "number" && isNumberLitStr(exprTs)) ||
  (returnType === "string" && isSimpleStrLit(exprTs));

export const coerceReturnExpr = (
  expr: unknown,
  exprTs: string,
  env: CompileEnv
): string => {
  if (env.returnAsNumber === true) {
    if (BIGINT_LIT_REGEX.test(exprTs)) {
      return exprTs.slice(0, -1);
    }
    return `Number(${exprTs})`;
  }
  const ret = env.returnType;
  if (
    env.dynamicTypes === true &&
    ret !== undefined &&
    ret !== "unknown" &&
    !ret.includes(" is ") &&
    !isAtomicReturnOfType(exprTs, ret) &&
    !paramMatchesType(exprTs, ret, env)
  ) {
    const inferred = inferExprType(expr, env);
    if (inferred !== undefined && returnTypeMatches(inferred, ret)) {
      return exprTs;
    }
    return `((${exprTs}) as unknown as ${ret})`;
  }
  return exprTs;
};
