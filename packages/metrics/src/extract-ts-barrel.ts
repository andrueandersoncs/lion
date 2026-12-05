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
}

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

export const escapeTemplateChunk = (s: string): string =>
  s
    .replaceAll("\\", "\\\\")
    .replaceAll("`", "\\`")
    .replaceAll("${", "\\${")
    .replaceAll("\u0000", "\\u0000")
    .replaceAll("\r", "\\r")
    .replaceAll("\n", "\\n");
