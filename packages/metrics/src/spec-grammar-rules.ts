/**
 * Canonical Lion spec authoring guard tables, whole-class spec schema validator, empty-generic collection guard, and actionable diagnostic formatters for extract-ts.
 */

import { nearestNameInSorted } from "../../core/src/evaluation/edit-distance-kernel.ts";
import {
  type LionModuleSpec,
  SPEC_DIALECT_TABLE,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "./extract-ts-core.ts";
import {
  applyDeclToConstScope,
  bindingsFromDecl,
  extractBoundNames,
  findConstReassignments,
  SKIP_SPEC_HEADS,
} from "./spec-grammar-helpers.ts";
import {
  findUnresolvedSpecConstants,
  formatUnresolvedSpecConstantDiagnostic,
} from "./spec-unresolved-constants.ts";
import {
  findUnusedSpecSymbols,
  formatUnusedSpecSymbolDiagnostic,
} from "./spec-unused-symbols.ts";

export {
  bindingsFromDecl,
  extractBoundNames,
  findBareUndefinedOrNullStrings,
  findConstReassignments,
} from "./spec-grammar-helpers.ts";

interface WalkContext {
  readonly arities: ReadonlyMap<string, ArityRange>;
  readonly declaredNames: ReadonlySet<string>;
  readonly errors: string[];
  readonly inConst: boolean;
  readonly returns?: string | undefined;
  readonly where: string;
}

export type ArityRange = readonly [number, number];

type SpecialWalker = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext,
  inStmtPos: boolean
) => void;

export const INVALID_OPERATOR_HINTS: Readonly<Record<string, string>> = {
  "!": 'use ["not", x]',
  "!==": 'use ["!=", a, b]',
  "%": 'use ["number/remainder", a, b]',
  "&": 'use ["bit/and", a, b]',
  "&&": 'use ["and", ...]',
  "*": 'use ["number/multiply", a, b]',
  "**": 'use ["number/power", a, b]',
  "+": 'use ["number/add", a, b]',
  "-": 'use ["number/subtract", a, b]',
  "...":
    'use ["spread", expr] inside ["array/make", ...] (dot-dot-dot is only valid as an entry inside ["object/spread", ...])',
  "/": 'use ["number/divide", a, b]',
  "<": 'use ["number/lessThan", a, b]',
  "<<": 'use ["bit/shl", a, b]',
  "<=": 'use ["number/lessThanOrEqualTo", a, b]',
  "==": 'use ["=", a, b]',
  "===": 'use ["=", a, b]',
  ">": 'use ["number/greaterThan", a, b]',
  ">=": 'use ["number/greaterThanOrEqualTo", a, b]',
  ">>": 'use ["bit/shr", a, b]',
  ">>>": 'use ["bit/ushr", a, b]',
  "^": 'use ["bit/xor", a, b]',
  "array/append": 'use ["array/concat", a, b]',
  "array/contains?": 'use ["array/includes?", arr, item]',
  "array/get": 'use ["index", arr, i] or ["array/at", arr, i]',
  "array/len": 'use ["array/length", arr]',
  "array/pop": 'use ["array/pop!", arr]',
  "array/push": 'use ["array/push!", arr, item]',
  "array/set": 'use ["array/set!", arr, i, value]',
  "array/spread": 'use ["array/make", ["spread", ...]]',
  "define-mut": 'use ["let", name, value]',
  "eq?": 'use ["value/equals?", a, b]',
  "for-each": 'use ["for-of", item, iterable, body]',
  "is-array":
    'use ["value/array?", x] or [".call", ["global", "Array"], "isArray", x]',
  "map/clear": 'use ["map/clear!", m]',
  "map/delete": 'use ["map/delete!", m, k]',
  "map/has": 'use ["map/has?", m, k]',
  "map/set": 'use ["map/set!", m, k, v]',
  mut: 'use ["let", name, value]',
  neq: 'use ["!=", a, b]',
  "nil?": 'use ["value/null?", x]',
  "not-equals": 'use ["not", ["value/equals?", a, b]]',
  "not=": 'use ["!=", a, b]',
  "null?": 'use ["value/null?", x]',
  "number/div": 'use ["number/divide", a, b]',
  "number/eq": 'use ["number/equals?", a, b]',
  "number/gt": 'use ["number/greaterThan", a, b]',
  "number/gte": 'use ["number/greaterThanOrEqualTo", a, b]',
  "number/lt": 'use ["number/lessThan", a, b]',
  "number/lte": 'use ["number/lessThanOrEqualTo", a, b]',
  "number/minus": 'use ["number/subtract", a, b]',
  "number/mul": 'use ["number/multiply", a, b]',
  "number/neg": 'use ["number/negate", x] or ["number/subtract", 0, x]',
  "number/plus": 'use ["number/add", a, b]',
  "object/has": 'use ["object/has?", obj, k]',
  set: 'use ["set!", name, value]',
  "set/add": 'use ["set/add!", s, v]',
  "set/delete": 'use ["set/delete!", s, v]',
  "set/has": 'use ["set/has?", s, v]',
  "string/append": 'use ["string/concat", a, b]',
  "string/contains?": 'use ["string/includes", s, sub]',
  "string/ends-with?": 'use ["string/endsWith", s, suffix]',
  "string/equals": 'use ["string/equals?", a, b] or ["=", a, b]',
  "string/len": 'use ["string/length", s]',
  "string/starts-with?": 'use ["string/startsWith", s, prefix]',
  "string/substr": 'use ["string/slice", s, start, end]',
  "string/substring": 'use ["string/slice", s, start, end]',
  "string/trimEnd": 'use [".call", s, "trimEnd"]',
  "string/trimStart": 'use [".call", s, "trimStart"]',
  tpl: 'use ["template", ...]',
  "ts/in": 'use ["in-op", key, obj] or ["object/has?", obj, key]',
  "ts/instanceof": 'use ["instanceof", value, Ctor]',
  "ts/new": 'use ["new", Ctor, ...]',
  "ts/return": 'use ["return", value]',
  "ts/throw": 'use ["throw", err]',
  "ts/typeof":
    'use ["typeof", x] or ["value/string?", x] / ["value/number?", x] / ["value/boolean?", x]',
  "ts/void": 'use ["undefined"]',
  "value/eq?": 'use ["value/equals?", a, b]',
  "value/not-equals?": 'use ["not", ["value/equals?", a, b]]',
  "|": 'use ["bit/or", a, b]',
  "||": 'use ["or", ...]',
  "~": 'use ["bit/not", x]',
  "?.call": 'use ["ts/opt-mcall", obj, "method", ...]',
  "ts/as": 'use ["as", expr, "Type"]',
  "ts/index": 'use ["index", target, key]',
  "ts/mcall": 'use [".call", obj, "method", ...]',
  "ts/null": 'use ["null"]',
  "ts/undefined": 'use ["undefined"]',
};

export const BARE_GLOBAL_HINTS: Readonly<Record<string, string>> = {
  Array: 'use ["ts/call", ["global", "Array"], ...]',
  BigInt: 'use ["ts/call", ["global", "BigInt"], ...]',
  Boolean: 'use ["ts/call", ["global", "Boolean"], ...]',
  Buffer: 'use [".call", ["global", "Buffer"], ...]',
  Date: 'use ["new", "Date", ...] or ["ts/call", ["global", "Date"], ...]',
  Error: 'use ["new", "Error", ...] or ["ts/call", ["global", "Error"], ...]',
  JSON: 'use [".call", ["global", "JSON"], ...]',
  Map: 'use ["new", "Map", ...]',
  Math: 'use [".call", ["global", "Math"], ...]',
  Number: 'use ["ts/call", ["global", "Number"], ...]',
  Object: 'use ["ts/call", ["global", "Object"], ...]',
  Promise:
    'use ["new", "Promise", ...] or [".call", ["global", "Promise"], ...]',
  RangeError: 'use ["new", "RangeError", ...]',
  RegExp: 'use ["new", "RegExp", ...] or ["regex", pattern, flags]',
  Set: 'use ["new", "Set", ...]',
  String: 'use ["ts/call", ["global", "String"], ...]',
  Symbol: 'use ["ts/call", ["global", "Symbol"], ...]',
  TextDecoder: 'use ["new", "TextDecoder", ...]',
  TextEncoder: 'use ["new", "TextEncoder", ...]',
  TypeError: 'use ["new", "TypeError", ...]',
  Uint8Array: 'use ["new", "Uint8Array", ...]',
  WeakMap: 'use ["new", "WeakMap", ...]',
  WeakSet: 'use ["new", "WeakSet", ...]',
  AbortController: 'use ["new", "AbortController"]',
  AbortSignal: 'use [".call", ["global", "AbortSignal"], ...]',
  Intl: 'use [".call", ["global", "Intl"], ...]',
  ReferenceError: 'use ["new", "ReferenceError", ...]',
  Reflect: 'use [".call", ["global", "Reflect"], ...]',
  SyntaxError: 'use ["new", "SyntaxError", ...]',
  URIError: 'use ["new", "URIError", ...]',
  URL: 'use ["new", "URL", ...] or [".call", ["global", "URL"], ...]',
  URLSearchParams: 'use ["new", "URLSearchParams", ...]',
  console: 'use [".call", ["global", "console"], ...]',
  crypto: 'use [".call", ["global", "crypto"], ...]',
  globalThis: 'use [".", ["global", "globalThis"], ...]',
  performance: 'use [".call", ["global", "performance"], ...]',
  process:
    'use [".", ["global", "process"], ...] or [".call", ["global", "process"], ...]',
};

export const JS_RESERVED_KEYWORD_HINTS: Readonly<Record<string, string>> = {
  await: 'use ["ts/await", expr] inside an async spec function',
  case: 'use ["switch", expr, [caseVal, body], ["default", fallback]]',
  catch: 'use ["try", body, "err", handler]',
  class: 'declare classes via the spec\'s top-level "classes" array',
  const: 'use ["define", name, value]',
  debugger: "not supported in Lion specs",
  default: 'use ["default", body] inside a ["switch", ...] branch',
  delete: 'use ["object/remove", obj, key] or ["map/delete!", m, k]',
  do: 'use ["while", cond, body]',
  else: 'use ["else", value] inside ["cond", ...] or 4-arg ["if", test, then, else]',
  enum: 'declare union types via the spec\'s top-level "types" map',
  export: 'set "export": true on the spec function/constant entry',
  extends:
    'declare inheritance in the spec\'s top-level "classes" or "interfaces" metadata',
  false: 'use boolean literal false rather than calling ["false", ...]',
  finally: 'use ["try", body, "err", handler]',
  function: 'use ["lambda", [params...], body] or ["ts/fn", [params...], body]',
  implements:
    'declare interface conformance in the spec\'s top-level "classes" metadata',
  import: 'declare imports in the spec\'s top-level "imports" array',
  in: 'use ["object/has?", obj, key] or ["for-of", ...] instead of JS in',
  interface: 'declare interfaces in the spec\'s top-level "interfaces" map',
  package: "not a valid Lion spec operator",
  private: 'set "export": false on the spec function/constant entry',
  protected: "not a valid Lion spec operator",
  public: 'set "export": true on the spec function/constant entry',
  static: 'declare static members via the spec\'s top-level "classes" metadata',
  this: 'reference "this" as an identifier or property target ([ ".", "this", ... ]), not a call head',
  true: 'use boolean literal true rather than calling ["true", ...]',
  var: 'use ["let", name, value] for mutable bindings or ["define", name, value] for const',
  void: 'use ["undefined"] instead of void',
  with: "not supported in strict TypeScript",
};

export const EXTRA_SLASH_OPERATORS: readonly string[] =
  SPEC_DIALECT_TABLE.extraSlashOperators;

export const STATEMENT_IN_EXPR_HINTS: Readonly<Record<string, string>> = {
  block:
    'use ["begin", ...] when an expression value is needed, or place ["block", ...] in statement position',
  define:
    'place ["define", name, value] directly as a statement inside ["begin", ...] or ["block", ...]',
  if: '2-argument if without an else branch is statement-only (provide an else expression ["if", test, thenExpr, elseExpr])',
  let: 'place ["let", name, value] directly as a statement inside ["begin", ...] or ["block", ...]',
};

export const EMPTY_GENERIC_COLLECTIONS: Readonly<Record<string, string>> = {
  Map: "Map<K, V>",
  Set: "Set<T>",
  WeakMap: "WeakMap<K, V>",
  WeakSet: "WeakSet<T>",
};

export const SPEC_SCHEMA_ALLOWED_KEYS: Readonly<
  Record<string, readonly string[]>
> = {
  barrel: ["entries", "registries"],
  barrelEntry: [
    "export",
    "from",
    "key",
    "reExportNames",
    "reExportTypeNames",
    "registry",
  ],
  barrelRegistry: ["doc", "kind", "name", "type"],
  class: [
    "abstract",
    "afterFunctions",
    "doc",
    "export",
    "extends",
    "fields",
    "implements",
    "methods",
    "name",
    "typeParams",
  ],
  classField: ["doc", "init", "modifiers", "name", "optional", "type"],
  classMethod: [
    "async",
    "body",
    "doc",
    "generator",
    "kind",
    "localNames",
    "modifiers",
    "name",
    "params",
    "returns",
    "runtimeOnly",
    "typeParams",
  ],
  constant: [
    "afterFunctions",
    "doc",
    "export",
    "mutable",
    "name",
    "numericMode",
    "runtimeOnly",
    "type",
    "value",
  ],
  function: [
    "async",
    "body",
    "doc",
    "export",
    "functionDecl",
    "generator",
    "localNames",
    "name",
    "nullAsUndefined",
    "numericMode",
    "params",
    "returns",
    "runtimeOnly",
    "typeParams",
  ],
  import: [
    "defaultName",
    "from",
    "fromSpec",
    "lionAliases",
    "names",
    "typeNames",
  ],
  module: [
    "barrel",
    "classes",
    "constants",
    "description",
    "dynamicTypes",
    "exportNames",
    "fileDirectives",
    "functions",
    "imports",
    "interfaces",
    "module",
    "numericMode",
    "reExports",
    "registerIn",
    "statements",
    "target",
    "theorems",
    "tier",
    "types",
  ],
  reExport: ["from", "names", "typeNames"],
  registerIn: [
    "barrel",
    "export",
    "key",
    "reExportNames",
    "reExportTypeNames",
    "registry",
  ],
  theorem: ["goal", "kind", "name", "spec"],
};

export const SPEC_SCHEMA_KEY_HINTS: Readonly<Record<string, string>> = {
  "import.default":
    'LionImportSpec only supports named imports ("names" / "typeNames"); import named exports instead of a default import',
  "import.namespace":
    'LionImportSpec only supports named imports ("names" / "typeNames"); import named exports instead of a namespace import',
  "import.typeOnly": 'use "typeNames" instead of "typeOnly"',
  "module.constantsAfter":
    'set "afterFunctions": true on each constant entry inside "constants" instead of "constantsAfter"',
  "theorem.assert": 'use "goal" instead of "assert"',
  "theorem.claim": 'use "goal" instead of "claim"',
  "theorem.expr": 'use "goal" instead of "expr"',
  "theorem.formula": 'use "goal" instead of "formula"',
  "theorem.prop": 'use "goal" instead of "prop"',
  "theorem.property": 'use "goal" instead of "property"',
  "theorem.quantified":
    'use "goal" for theorem statements (e.g. ["not", ["exists", [...], ...]])',
  "theorem.statement": 'use "goal" instead of "statement"',
  "theorem.vars":
    'use "goal": ["not", ["exists", [["?x", "value/integer?"]], ...]] instead of "vars"',
  "function.returnType": 'use "returns" instead of "returnType"',
  "function.exported": 'use "export" instead of "exported"',
  "constant.exported": 'use "export" instead of "exported"',
};

export const SPEC_SCHEMA_ALLOWED_ENUMS: Readonly<
  Record<string, readonly string[]>
> = {
  "barrelRegistry.kind": ["array", "record"],
  "classMethod.kind": ["constructor", "get", "method", "set"],
  "constant.numericMode": ["bigint", "number"],
  "function.numericMode": ["bigint", "number"],
  "module.numericMode": ["bigint", "number"],
  "module.tier": ["compiled-module", "verified-kernel"],
  "theorem.kind": ["calc", "invariant", "prove"],
};

export const SPEC_SCHEMA_ENUM_HINTS: Readonly<Record<string, string>> = {
  "barrelRegistry.kind=list": 'use "array" instead of "list"',
  "barrelRegistry.kind=map": 'use "record" instead of "map"',
  "barrelRegistry.kind=object": 'use "record" instead of "object"',
  "classMethod.kind=ctor": 'use "constructor" instead of "ctor"',
  "classMethod.kind=getter": 'use "get" instead of "getter"',
  "classMethod.kind=setter": 'use "set" instead of "setter"',
  "module.tier=kernel": 'use "verified-kernel" instead of "kernel"',
  "module.tier=module": 'use "compiled-module" instead of "module"',
};

const SUPPORTED_SPEC_OPERATOR_SET: ReadonlySet<string> = new Set(
  SUPPORTED_SPEC_OPERATORS
);

const IDENT_HEAD_REGEX: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export const VALID_SYMBOLIC_SPEC_HEADS: ReadonlySet<string> =
  SPEC_DIALECT_TABLE.validSymbolicSpecHeads;

const GENERIC_CALL_HEAD_REGEX: RegExp = /^([A-Za-z_$][A-Za-z0-9_$.]*)<(.+)>$/;

const IMPORT_ALIAS_SPLIT_REGEX: RegExp = /\s+as\s+/;

const DOTTED_IDENT_REGEX: RegExp =
  /^([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)$/;

const FUNCTION_BOUNDARY_HEADS: ReadonlySet<string> =
  SPEC_DIALECT_TABLE.functionBoundaryHeads;

export const HYPHENATED_SPEC_HEADS: readonly string[] =
  SPEC_DIALECT_TABLE.hyphenatedSpecHeads;

const HYPHENATED_SPEC_HEAD_SET: ReadonlySet<string> = new Set(
  HYPHENATED_SPEC_HEADS
);

export const CONSTANT_BUILTIN_HEADS: ReadonlySet<string> = new Set([
  ...SUPPORTED_SPEC_OPERATORS,
  ".",
  "?.",
  ".call",
  "?.call",
  "index",
  "as",
  "typeof",
  "instanceof",
  "void",
  "delete",
  "spread",
  "...",
  "??",
  "?",
  "and",
  "or",
  "not",
  "+",
  "-",
  "*",
  "/",
  "%",
  "=",
  "<",
  "<=",
  ">",
  ">=",
  "in-op",
  "kv",
  "prop",
  "obj",
  "record",
  "template",
  "global",
  "new",
  "cond",
  "else",
  "begin",
  "quote",
  "regex",
  "undefined",
  "null",
  "lambda",
  "ts/fn",
  "ts/gen",
  "ts/async-lambda",
  "yield",
  "yield*",
  "await",
  "return",
]);

const CONTROL_FLOW_HEADS: ReadonlySet<string> =
  SPEC_DIALECT_TABLE.controlFlowHeads;

export const formatArityRange = (range: readonly [number, number]): string => {
  const min = range[0];
  const max = range[1];
  if (!Number.isFinite(max)) {
    return `${min}+`;
  }
  return min === max ? `${min}` : `${min}..${max}`;
};

export const formatStatementInExprError = (
  where: string,
  head: string
): string => {
  const hint =
    STATEMENT_IN_EXPR_HINTS[head] ??
    'move this statement into a ["begin", ...] or ["block", ...] body';
  return `${where}: statement-only form "${head}" cannot be used in expression position (${hint})`;
};

/** Returns every canonical SUPPORTED_SPEC_OPERATORS entry sharing head's `<namespace>/` prefix (or empty array if none). */
export const operatorsInNamespace = (head: string): readonly string[] => {
  const slash = head.indexOf("/");
  if (slash <= 0) {
    return [];
  }
  const prefix = head.slice(0, slash + 1);
  const matches = [] as string[];
  for (const op of SUPPORTED_SPEC_OPERATORS) {
    if (op.startsWith(prefix)) {
      matches.push(op);
    }
  }
  return matches;
};

export const formatUnknownSpecOperatorError = (
  where: string,
  head: string,
  suggestion: string | null
): string => {
  if (suggestion !== null) {
    return `${where}: unknown Lion spec operator "${head}" (did you mean "${suggestion}"?)`;
  }
  const inNamespace = operatorsInNamespace(head);
  if (inNamespace.length > 0) {
    const slash = head.indexOf("/");
    const prefix = head.slice(0, slash + 1);
    return `${where}: unknown Lion spec operator "${head}" (available ${prefix}* operators: ${inNamespace.join(", ")})`;
  }
  return `${where}: unknown Lion spec operator "${head}" (not in extract-ts-core SUPPORTED_SPEC_OPERATORS)`;
};

const checkObjectKeys = (
  section: string,
  where: string,
  obj: unknown,
  errors: string[]
): void => {
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return;
  }
  const allowed = SPEC_SCHEMA_ALLOWED_KEYS[section];
  if (allowed === undefined) {
    return;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    const fieldKey = `${section}.${key}`;
    if (allowed.includes(key)) {
      const allowedEnum = SPEC_SCHEMA_ALLOWED_ENUMS[fieldKey];
      if (allowedEnum === undefined) {
        continue;
      }
      const enumVal = rec[key];
      if (enumVal === undefined) {
        continue;
      }
      if (typeof enumVal === "string" && allowedEnum.includes(enumVal)) {
        continue;
      }
      const enumHint =
        typeof enumVal === "string"
          ? SPEC_SCHEMA_ENUM_HINTS[`${fieldKey}=${enumVal}`]
          : undefined;
      const enumSuffix =
        enumHint === undefined
          ? (() => {
              const enumSuggestion =
                typeof enumVal === "string"
                  ? nearestNameInSorted(enumVal, allowedEnum, 3)
                  : null;
              if (enumSuggestion !== null) {
                return ` (did you mean "${enumSuggestion}"?)`;
              }
              return ` (allowed: ${allowedEnum.join(", ")})`;
            })()
          : ` (${enumHint})`;
      errors.push(
        `${where}: invalid ${fieldKey} ${JSON.stringify(enumVal)}${enumSuffix}`
      );
      continue;
    }
    const explicitHint = SPEC_SCHEMA_KEY_HINTS[fieldKey];
    if (explicitHint !== undefined) {
      errors.push(
        `${where}: unknown ${section} key "${key}" (${explicitHint})`
      );
      continue;
    }
    const suggestion = nearestNameInSorted(key, allowed, 3);
    const suffix =
      suggestion === null
        ? ` (allowed: ${allowed.join(", ")})`
        : ` (did you mean "${suggestion}"?)`;
    errors.push(`${where}: unknown ${section} key "${key}"${suffix}`);
  }
};

const checkArraySectionKeys = (
  section: string,
  label: string,
  items: unknown,
  errors: string[]
): void => {
  if (!Array.isArray(items)) {
    return;
  }
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    checkObjectKeys(section, `${label}[${i}]`, item, errors);
  }
};

/** Validates keys across every declaration section of a LionModuleSpec against canonical allowed-key tables with hints and edit-distance suggestions. */
export const validateSpecSchema = (spec: unknown): readonly string[] => {
  const errors = [] as string[];
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
    return errors;
  }
  const rec = spec as Record<string, unknown>;
  checkObjectKeys("module", "spec", rec, errors);
  checkArraySectionKeys("import", "imports", rec.imports, errors);
  checkArraySectionKeys("constant", "constants", rec.constants, errors);
  checkArraySectionKeys("function", "functions", rec.functions, errors);
  checkArraySectionKeys("theorem", "theorems", rec.theorems, errors);
  if (Array.isArray(rec.theorems)) {
    for (
      let ti = 0;
      ti < (rec.theorems as readonly unknown[]).length;
      ti += 1
    ) {
      const th = (rec.theorems as readonly unknown[])[ti];
      if (typeof th === "object" && th !== null && !Array.isArray(th)) {
        const tr = th as Record<string, unknown>;
        const tName = tr.name;
        const tKind = tr.kind;
        if (typeof tName !== "string" || (tName as string).length === 0) {
          errors.push(
            `theorems[${ti}]: theorem requires a non-empty string "name"`
          );
        }
        if (
          (tKind === undefined || tKind === "prove") &&
          (!Array.isArray(tr.goal) ||
            (tr.goal as readonly unknown[]).length === 0)
        ) {
          errors.push(
            `theorems[${ti}]: prove theorem requires a non-empty array "goal" (e.g. ["not", ["exists", [...], ...]])`
          );
        }
      }
    }
  }
  checkArraySectionKeys("reExport", "reExports", rec.reExports, errors);
  checkArraySectionKeys("registerIn", "registerIn", rec.registerIn, errors);
  const barrel = rec.barrel;
  if (typeof barrel === "object" && barrel !== null && !Array.isArray(barrel)) {
    const bRec = barrel as Record<string, unknown>;
    checkObjectKeys("barrel", "barrel", bRec, errors);
    checkArraySectionKeys(
      "barrelEntry",
      "barrel.entries",
      bRec.entries,
      errors
    );
    checkArraySectionKeys(
      "barrelRegistry",
      "barrel.registries",
      bRec.registries,
      errors
    );
  }
  const classes = rec.classes;
  if (Array.isArray(classes)) {
    checkArraySectionKeys("class", "classes", classes, errors);
    for (let i = 0; i < classes.length; i += 1) {
      const cls = classes[i];
      if (typeof cls !== "object" || cls === null || Array.isArray(cls)) {
        continue;
      }
      const cRec = cls as Record<string, unknown>;
      checkArraySectionKeys(
        "classField",
        `classes[${i}].fields`,
        cRec.fields,
        errors
      );
      checkArraySectionKeys(
        "classMethod",
        `classes[${i}].methods`,
        cRec.methods,
        errors
      );
    }
  }
  return errors;
};

/** Returns a diagnostic when a ["new", ctor, arg] form passes an empty array literal to an unparameterized generic collection (Set, Map, WeakSet, WeakMap), which infers never-typed elements under strict TypeScript. */
export const checkUntypedEmptyCollection = (
  where: string,
  expr: readonly unknown[]
): string | undefined => {
  if (expr.length !== 3) {
    return undefined;
  }
  const ctor = expr[1];
  if (typeof ctor !== "string") {
    return undefined;
  }
  const typedForm = EMPTY_GENERIC_COLLECTIONS[ctor];
  if (typedForm === undefined) {
    return undefined;
  }
  const arg = expr[2];
  if (!Array.isArray(arg)) {
    return undefined;
  }
  const isEmptyArrayMake = arg.length === 1 && arg[0] === "array/make";
  const isEmptyQuoteArray =
    arg.length === 2 &&
    arg[0] === "quote" &&
    Array.isArray(arg[1]) &&
    (arg[1] as readonly unknown[]).length === 0;
  if (isEmptyArrayMake || isEmptyQuoteArray) {
    return `${where}: untyped ["new", "${ctor}", []] infers never-typed elements under strict TypeScript (use ["new", "${typedForm}"] without an empty array argument)`;
  }
  return undefined;
};

const withBindings = (
  shadowed: ReadonlySet<string>,
  names: readonly string[]
): ReadonlySet<string> => {
  if (names.length === 0) {
    return shadowed;
  }
  const next = new Set<string>(shadowed);
  for (const name of names) {
    next.add(name);
  }
  return next;
};

const collectDeclaredNames = (spec: LionModuleSpec): ReadonlySet<string> => {
  const names = new Set<string>();
  for (const fn of spec.functions ?? []) {
    names.add(fn.name);
  }
  for (const c of spec.constants ?? []) {
    names.add(c.name);
  }
  for (const cls of spec.classes ?? []) {
    names.add(cls.name);
  }
  for (const imp of spec.imports ?? []) {
    if (typeof imp.defaultName === "string" && imp.defaultName.length > 0) {
      names.add(imp.defaultName);
    }
    for (const rawName of imp.names ?? []) {
      const parts = rawName.split(IMPORT_ALIAS_SPLIT_REGEX);
      const localName = (parts[1] ?? parts[0] ?? "").trim();
      if (localName.length > 0) {
        names.add(localName);
      }
    }
  }
  return names;
};

const checkCallArity = (
  callee: string,
  args: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (shadowed.has(callee)) {
    return;
  }
  const range = ctx.arities.get(callee);
  if (range === undefined) {
    return;
  }
  const min = range[0];
  const max = range[1];
  const hasSpread = args.some(
    (arg) => Array.isArray(arg) && (arg[0] === "spread" || arg[0] === "...")
  );
  const fixedCount = hasSpread
    ? args.filter(
        (arg) =>
          !(Array.isArray(arg) && (arg[0] === "spread" || arg[0] === "..."))
      ).length
    : args.length;
  const bad = hasSpread
    ? fixedCount > max
    : args.length < min || args.length > max;
  if (bad) {
    ctx.errors.push(
      `${ctx.where}: call to "${callee}" passes ${args.length} argument(s), but "${callee}" accepts ${formatArityRange(range)}`
    );
  }
};

const findDirectControlFlow = (expr: unknown): string | undefined => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return undefined;
  }
  const head = expr[0];
  if (typeof head === "string") {
    if (CONTROL_FLOW_HEADS.has(head)) {
      return head;
    }
    if (SKIP_SPEC_HEADS.has(head) || FUNCTION_BOUNDARY_HEADS.has(head)) {
      return undefined;
    }
  }
  for (let i = 1; i < expr.length; i += 1) {
    const nested = findDirectControlFlow(expr[i]);
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
};

const walkBeginForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext,
  inStmtPos: boolean
): void => {
  if (!inStmtPos) {
    const flow = findDirectControlFlow(expr);
    if (flow !== undefined) {
      ctx.errors.push(
        `${ctx.where}: expression-position ["begin", ...] compiles as an IIFE and captures/breaks "${flow}" (move into statement position or return a final expression instead)`
      );
    }
  }
  walkSequential(expr.slice(1), shadowed, ctx);
};

const walkSequential = (
  items: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  let current = shadowed;
  for (const item of items) {
    walkSpecExpr(item, current, ctx, true);
    current = withBindings(current, bindingsFromDecl(item));
  }
};

const walkObjectSpread = (
  entries: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  for (const entry of entries) {
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
      for (const val of Object.values(entry)) {
        walkSpecExpr(val, shadowed, ctx, false);
      }
      continue;
    }
    if (!Array.isArray(entry) || entry.length < 2) {
      walkSpecExpr(entry, shadowed, ctx, false);
      continue;
    }
    const tag = entry[0];
    if (tag === "...") {
      walkSpecExpr(entry[1], shadowed, ctx, false);
    } else if (tag === "computed") {
      walkSpecExpr(entry[1], shadowed, ctx, false);
      walkSpecExpr(entry[2], shadowed, ctx, false);
    } else if (tag === "when" || tag === "unless") {
      walkSpecExpr(entry[1], shadowed, ctx, false);
      walkSpecExpr(entry[3], shadowed, ctx, false);
    } else if (tag === "kv" || tag === "prop" || tag === "getter") {
      walkSpecExpr(entry[2], shadowed, ctx, tag === "getter");
    } else {
      walkSpecExpr(entry, shadowed, ctx, false);
    }
  }
};

const walkBranches = (
  branches: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext,
  branchInStmtPos: boolean
): void => {
  for (const branch of branches) {
    if (Array.isArray(branch) && branch.length >= 2) {
      if (branch[0] !== "else") {
        walkSpecExpr(branch[0], shadowed, ctx, false);
      }
      walkSpecExpr(branch[1], shadowed, ctx, branchInStmtPos);
    }
  }
};

const walkSlice = (
  items: readonly unknown[],
  start: number,
  shadowed: ReadonlySet<string>,
  ctx: WalkContext,
  inStmtPos: boolean
): void => {
  for (let i = start; i < items.length; i += 1) {
    walkSpecExpr(items[i], shadowed, ctx, inStmtPos);
  }
};

const walkLambdaForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const rawParams = Array.isArray(expr[1])
    ? (expr[1] as readonly unknown[])
    : [];
  const fnCtx = ctx.inConst
    ? {
        arities: ctx.arities,
        declaredNames: ctx.declaredNames,
        errors: ctx.errors,
        inConst: false,
        where: ctx.where,
      }
    : ctx;
  const bodyShadowed = checkParamDefaults(rawParams, shadowed, fnCtx);
  walkSpecExpr(expr[2], bodyShadowed, fnCtx, true);
};

const walkAsForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const inner = expr[1];
  if (Array.isArray(inner) && inner[0] === "new") {
    walkSlice(inner, 2, shadowed, ctx, false);
    return;
  }
  walkSpecExpr(inner, shadowed, ctx, false);
};

const walkNewForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const emptyErr = checkUntypedEmptyCollection(ctx.where, expr);
  if (emptyErr !== undefined) {
    ctx.errors.push(emptyErr);
  }
  walkSlice(expr, 2, shadowed, ctx, false);
};

const walkEffectGenSelfForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  walkSpecExpr(expr[1], shadowed, ctx, false);
  walkSequential(expr.slice(2), shadowed, ctx);
};

const walkForForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (expr.length < 5 || typeof expr[1] === "string") {
    ctx.errors.push(
      `${ctx.where}: bare "for" requires C-style init/cond/step clauses (e.g. ["for", ["let", "i", 0], ...]), not a variable name — use ["for-range", "i", start, end, ...body] for range loops`
    );
    return;
  }
  walkSpecExpr(expr[1], shadowed, ctx, true);
  const loopShadowed = withBindings(shadowed, bindingsFromDecl(expr[1]));
  walkSpecExpr(expr[2], loopShadowed, ctx, false);
  walkSpecExpr(expr[3], loopShadowed, ctx, true);
  walkSequential(expr.slice(4), loopShadowed, ctx);
};

const walkForOfForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  walkSpecExpr(expr[2], shadowed, ctx, false);
  const loopShadowed = withBindings(shadowed, extractBoundNames(expr[1]));
  walkSequential(expr.slice(3), loopShadowed, ctx);
};

const walkForRangeForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  walkSpecExpr(expr[2], shadowed, ctx, false);
  walkSpecExpr(expr[3], shadowed, ctx, false);
  const loopShadowed = withBindings(shadowed, extractBoundNames(expr[1]));
  walkSequential(expr.slice(4), loopShadowed, ctx);
};

const walkIfForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext,
  inStmtPos: boolean
): void => {
  if (!inStmtPos && expr.length < 4) {
    ctx.errors.push(formatStatementInExprError(ctx.where, "if"));
    return;
  }
  walkSpecExpr(expr[1], shadowed, ctx, false);
  walkSpecExpr(expr[2], shadowed, ctx, inStmtPos);
  if (expr.length >= 4) {
    walkSpecExpr(expr[3], shadowed, ctx, inStmtPos);
  }
};

const walkWhileForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  walkSpecExpr(expr[1], shadowed, ctx, false);
  walkSequential(expr.slice(2), shadowed, ctx);
};

const walkSwitchForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  walkSpecExpr(expr[1], shadowed, ctx, false);
  for (const branch of expr.slice(2)) {
    if (
      !Array.isArray(branch) ||
      branch.length < 2 ||
      (branch[0] !== "case" && branch[0] !== "default")
    ) {
      ctx.errors.push(
        `${ctx.where}: switch clause must start with "case" or "default" (use ["case", ["label"], ...stmts] or ["default", ...stmts])`
      );
    } else {
      if (
        branch[0] === "case" &&
        (branch.length < 3 || !Array.isArray(branch[1]))
      ) {
        ctx.errors.push(
          `${ctx.where}: switch "case" requires a label array and body statements (use ["case", ["label"], ...stmts])`
        );
      }
      const start = branch[0] === "case" ? 2 : 1;
      walkSequential(branch.slice(start), shadowed, ctx);
    }
  }
};

const walkTryForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  walkSpecExpr(expr[1], shadowed, ctx, true);
  const catchShadowed = withBindings(shadowed, extractBoundNames(expr[2]));
  walkSpecExpr(expr[3], catchShadowed, ctx, true);
  if (expr.length >= 5) {
    walkSpecExpr(expr[4], shadowed, ctx, true);
  }
};

const checkBareGlobalTarget = (
  head: string,
  target: unknown,
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (
    typeof target === "string" &&
    Object.hasOwn(BARE_GLOBAL_HINTS, target as string) &&
    !shadowed.has(target as string) &&
    !ctx.declaredNames.has(target as string)
  ) {
    ctx.errors.push(
      `${ctx.where}: bare global "${target as string}" in "${head}" emits a string literal — wrap it as ["global", "${target as string}"]`
    );
  }
};

const walkCallForm = (
  head: string,
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const genericMatch = GENERIC_CALL_HEAD_REGEX.exec(head);
  const unshadowed = !(shadowed.has(head) || ctx.declaredNames.has(head));
  if (head === "-" && expr.length === 2) {
    ctx.errors.push(
      `${ctx.where}: bare unary "-" is rejected in Lion specs (use ["number/subtract", 0, x] or a negative number literal)`
    );
  } else if (Object.hasOwn(INVALID_OPERATOR_HINTS, head)) {
    ctx.errors.push(
      `${ctx.where}: invalid Lion spec operator "${head}" (${INVALID_OPERATOR_HINTS[head]})`
    );
  } else if (genericMatch !== null) {
    const fnName = genericMatch[1];
    const typeArgs = genericMatch[2];
    ctx.errors.push(
      `${ctx.where}: generic call head "${head}" is rejected by the self-hosted compiler (use ["ts/call-t", "${fnName}", "${typeArgs}", ...])`
    );
  } else if (Object.hasOwn(JS_RESERVED_KEYWORD_HINTS, head) && unshadowed) {
    ctx.errors.push(
      `${ctx.where}: JS reserved keyword "${head}" cannot be called as a Lion spec head (${JS_RESERVED_KEYWORD_HINTS[head]})`
    );
  } else if (Object.hasOwn(BARE_GLOBAL_HINTS, head) && unshadowed) {
    ctx.errors.push(
      `${ctx.where}: bare JS global "${head}" cannot be called directly in a Lion spec (${BARE_GLOBAL_HINTS[head]})`
    );
  } else if (head.startsWith("global/") && unshadowed) {
    const globalName = head.slice(7);
    const globalHint =
      BARE_GLOBAL_HINTS[globalName] ??
      `use ["ts/call", ["global", "${globalName}"], ...] or [".call", ["global", "${globalName}"], ...]`;
    ctx.errors.push(
      `${ctx.where}: invalid Lion spec operator "${head}" (${globalHint})`
    );
  } else if (
    head.includes("/") &&
    !SUPPORTED_SPEC_OPERATOR_SET.has(head) &&
    unshadowed
  ) {
    const suggestion = nearestNameInSorted(head, SUPPORTED_SPEC_OPERATORS, 4);
    ctx.errors.push(
      formatUnknownSpecOperatorError(ctx.where, head, suggestion)
    );
  } else if (
    head.includes("-") &&
    !head.includes("/") &&
    /^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(head) &&
    !HYPHENATED_SPEC_HEAD_SET.has(head) &&
    unshadowed
  ) {
    const hyphenSuggestion = nearestNameInSorted(
      head,
      HYPHENATED_SPEC_HEADS,
      4
    );
    const hyphenSuffix =
      hyphenSuggestion === null
        ? ' (JS identifiers cannot contain "-"; run `bun run extract --forms` to list valid Lion spec forms)'
        : ` (did you mean "${hyphenSuggestion}"? JS identifiers cannot contain "-")`;
    ctx.errors.push(
      `${ctx.where}: unknown hyphenated Lion spec form "${head}"${hyphenSuffix}`
    );
  } else if (ctx.inConst && unshadowed && !CONSTANT_BUILTIN_HEADS.has(head)) {
    ctx.errors.push(
      `${ctx.where}: raw array literal starting with "${head}" inside a constant compiles as a function call (wrap static data in ["quote", ...] or use ["array/make", ...])`
    );
  } else if (
    unshadowed &&
    !head.includes("/") &&
    !VALID_SYMBOLIC_SPEC_HEADS.has(head) &&
    !IDENT_HEAD_REGEX.test(head)
  ) {
    ctx.errors.push(
      `${ctx.where}: invalid symbolic Lion spec call head "${head}" (use canonical Lion spec operators such as ["number/add", ...], ["spread", ...], ["template", ...], or [".call", ...])`
    );
  }
  if ((head === "ts/call" || head === "ts/opt-call") && expr.length > 1) {
    checkBareGlobalTarget(head, expr[1], shadowed, ctx);
  }
  if (head === "ts/call" && typeof expr[1] === "string") {
    checkCallArity(expr[1] as string, expr.slice(2), shadowed, ctx);
  } else {
    checkCallArity(head, expr.slice(1), shadowed, ctx);
  }
};

const walkSpecExpr = (
  expr: unknown,
  shadowed: ReadonlySet<string>,
  ctx: WalkContext,
  inStmtPos: boolean
): void => {
  if (!Array.isArray(expr)) {
    if (typeof expr === "string") {
      const dotMatch = DOTTED_IDENT_REGEX.exec(expr);
      if (dotMatch !== null && shadowed.has(dotMatch[1] ?? "")) {
        ctx.errors.push(
          `${ctx.where}: bare dotted string "${expr}" looks like property access on local "${dotMatch[1]}" (use [".", "${dotMatch[1]}", "${dotMatch[2]}"] or ["quote", "${expr}"] for a literal string)`
        );
      }
    }
    if (expr !== null && typeof expr === "object") {
      if (
        Object.hasOwn(expr, "spread") &&
        Array.isArray((expr as Record<string, unknown>).spread)
      ) {
        ctx.errors.push(
          `${ctx.where}: object literal key "spread" with an expression array compiles as a literal property { spread: ... }, not object spread — use ["object/spread", ["...", expr], ...]`
        );
      }
      for (const value of Object.values(expr)) {
        walkSpecExpr(value, shadowed, ctx, false);
      }
    }
    return;
  }
  if (expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (typeof head === "number" || typeof head === "boolean" || head === null) {
    ctx.errors.push(
      `${ctx.where}: raw array literal starting with ${JSON.stringify(head)} compiles as a function call in a Lion spec (use ["array/make", ...] or ["quote", ...])`
    );
    return;
  }
  if (typeof head === "string") {
    if (SKIP_SPEC_HEADS.has(head)) {
      return;
    }
    if (!inStmtPos && STATEMENT_ONLY_FORMS.has(head)) {
      ctx.errors.push(formatStatementInExprError(ctx.where, head));
      return;
    }
    const special = SPECIAL_WALKERS[head];
    if (special !== undefined) {
      special(expr, shadowed, ctx, inStmtPos);
      return;
    }
    walkCallForm(head, expr, shadowed, ctx);
  }
  walkSlice(expr, 1, shadowed, ctx, false);
};

const checkBareNullishLiteral = (val: unknown, ctx: WalkContext): void => {
  if (val === "undefined" || val === "null") {
    ctx.errors.push(
      `${ctx.where}: bare string "${val as string}" compiles as a string literal rather than JS ${val as string} (use ["${val as string}"] for the value or ["quote", "${val as string}"] for the string)`
    );
  }
};

const checkParamDefaults = (
  params: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): ReadonlySet<string> => {
  let paramShadowed: ReadonlySet<string> = shadowed;
  for (const p of params) {
    if (Array.isArray(p) && p.length >= 3 && p[0] !== "destr") {
      if (p[1] !== "string") {
        checkBareNullishLiteral(p[2], ctx);
      }
      walkSpecExpr(p[2], paramShadowed, ctx, false);
    }
    paramShadowed = withBindings(paramShadowed, extractBoundNames(p));
  }
  return paramShadowed;
};

const walkDotForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const head = expr[0] as string;
  if ((head === "." || head === "?.") && expr.length !== 3) {
    ctx.errors.push(
      `${ctx.where}: "${head}" takes exactly 2 arguments (object, property), got ${expr.length - 1}`
    );
  }
  if (
    !(head === "." || head === "?.") &&
    (expr[2] === "replace" || expr[2] === "replaceAll") &&
    expr.length < 5
  ) {
    ctx.errors.push(
      `${ctx.where}: "${expr[2] as string}" requires 2 arguments (pattern, replacement); missing replacement emits undefined`
    );
  }
  if (expr.length > 1) {
    checkBareGlobalTarget(head, expr[1], shadowed, ctx);
    walkSpecExpr(expr[1], shadowed, ctx, false);
  }
  walkSlice(expr, 3, shadowed, ctx, false);
};

const walkTypeArgForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const head = expr[0] as string;
  if (expr.length > 1) {
    checkBareGlobalTarget(head, expr[1], shadowed, ctx);
    if (head === "ts/call-t" && typeof expr[1] === "string") {
      checkCallArity(expr[1] as string, expr.slice(3), shadowed, ctx);
    }
    walkSpecExpr(expr[1], shadowed, ctx, false);
  }
  if (head === "ts/call-t") {
    walkSlice(expr, 3, shadowed, ctx, false);
  }
};

const walkCollectionNewForm = (
  expr: readonly unknown[],
  _shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (expr.length < 2) {
    return;
  }
  const typeArg = expr[1];
  if (
    expr.length === 2 &&
    typeof typeArg === "string" &&
    typeArg.trim().length > 0
  ) {
    return;
  }
  const head = expr[0] as string;
  const desc =
    head === "set/new"
      ? 'type-arg string (use ["set/new", "T"])'
      : `comma-separated type-args string (use ["${head}", "K, V"])`;
  if (expr.length > 2) {
    ctx.errors.push(
      `${ctx.where}: "${head}" takes at most 1 ${desc}, got ${expr.length - 1}`
    );
  } else {
    const fromHint =
      head === "weakmap/new"
        ? ""
        : ` (for initial elements use ["${head === "set/new" ? "set/from" : "map/from"}", ...])`;
    ctx.errors.push(
      `${ctx.where}: "${head}" type-arg must be a non-empty ${desc}${fromHint}`
    );
  }
};

const walkExprTypeSlotForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const head = expr[0] as string;
  if (head === "instanceof") {
    if (expr.length !== 3) {
      ctx.errors.push(
        `${ctx.where}: "instanceof" takes exactly 2 arguments (value, Constructor), got ${expr.length - 1}`
      );
    }
  } else if (expr.length < 2 || expr.length > 3) {
    const desc =
      head === "set/from"
        ? 'iterable and optional type-arg string, e.g. ["set/from", items, "T"]'
        : 'entries and optional comma-separated type-args string, e.g. ["map/from", entries, "K, V"]';
    ctx.errors.push(
      `${ctx.where}: "${head}" takes 1..2 arguments (${desc}), got ${expr.length - 1}`
    );
  }
  if (expr.length > 1) {
    walkSpecExpr(expr[1], shadowed, ctx, false);
  }
};

const walkBindingValueForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  const valIdx = expr[0] === "define-destr" || expr[0] === "let-destr" ? 3 : 2;
  if (expr.length > valIdx) {
    checkBareNullishLiteral(expr[valIdx], ctx);
    walkSpecExpr(expr[valIdx], shadowed, ctx, false);
  }
};

const walkSetPropForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (expr.length > 1) {
    walkSpecExpr(expr[1], shadowed, ctx, false);
  }
  if (expr.length > 3) {
    checkBareNullishLiteral(expr[3], ctx);
    walkSpecExpr(expr[3], shadowed, ctx, false);
  }
};

const walkNullishCoalesceForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (expr.length < 3) {
    ctx.errors.push(
      `${ctx.where}: "??" requires at least 2 operands, got ${expr.length - 1}.`
    );
  }
  for (let i = 2; i < expr.length; i += 1) {
    checkBareNullishLiteral(expr[i], ctx);
  }
  walkSlice(expr, 1, shadowed, ctx, false);
};

const walkReturnForm = (
  expr: readonly unknown[],
  shadowed: ReadonlySet<string>,
  ctx: WalkContext
): void => {
  if (
    expr.length > 1 &&
    ctx.returns !== undefined &&
    !ctx.returns.includes("string")
  ) {
    checkBareNullishLiteral(expr[1], ctx);
  }
  walkSlice(expr, 1, shadowed, ctx, false);
};

/** Synthesizes a canonical Draft 2020-12 JSON Schema for specs/**\/*.lion.json directly from SPEC_SCHEMA_ALLOWED_KEYS, SPEC_SCHEMA_ALLOWED_ENUMS, SUPPORTED_SPEC_OPERATORS, and STATEMENT_ONLY_FORMS. */
export const buildSpecJsonSchema = (): Readonly<Record<string, unknown>> => {
  const defs = {} as Record<string, unknown>;
  for (const entry of Object.entries(SPEC_SCHEMA_ALLOWED_KEYS)) {
    const section = entry[0];
    const keys = entry[1];
    const props = {} as Record<string, unknown>;
    for (const k of keys) {
      const enumVals = SPEC_SCHEMA_ALLOWED_ENUMS[`${section}.${k}`];
      props[k] =
        enumVals === undefined ? {} : { enum: enumVals, type: "string" };
    }
    defs[section] = {
      additionalProperties: false,
      properties: props,
      type: "object",
    };
  }
  return {
    $defs: defs,
    $id: "https://lionlang.dev/schemas/lion-module-spec.schema.json",
    $ref: "#/$defs/module",
    $schema: "https://json-schema.org/draft/2020-12/schema",
    description:
      "Single-source JSON Schema generated directly from specs/metrics/spec-grammar-rules.lion.json and extract-ts-core.ts.",
    required: ["module", "target", "description"],
    title: "LionModuleSpec",
    "x-statement-only-forms": Array.from(STATEMENT_ONLY_FORMS).sort(),
    "x-supported-operators": SUPPORTED_SPEC_OPERATORS,
  };
};

const validateCallable = (
  where: string,
  params: readonly unknown[],
  body: unknown,
  returns: string | undefined,
  arities: ReadonlyMap<string, ArityRange>,
  declaredNames: ReadonlySet<string>,
  errors: string[],
  immutableModuleConsts: ReadonlySet<string>
): void => {
  const ctx = {
    arities,
    declaredNames,
    errors,
    inConst: false,
    returns,
    where,
  };
  const bodyShadowed = checkParamDefaults(params, new Set<string>(), ctx);
  walkSpecExpr(body, bodyShadowed, ctx, true);
  for (const ce of findConstReassignments(
    body,
    where,
    immutableModuleConsts,
    params
  )) {
    errors.push(ce);
  }
};

const walkTopLevelStatements = (
  stmts: readonly unknown[],
  immutableModuleConsts: ReadonlySet<string>,
  declaredNames: ReadonlySet<string>,
  arities: ReadonlyMap<string, ArityRange>,
  errors: string[]
): void => {
  let stmtShadowed: ReadonlySet<string> = new Set<string>();
  const stmtConsts = new Set<string>(immutableModuleConsts);
  for (let i = 0; i < stmts.length; i += 1) {
    const stmt = stmts[i];
    const where = `statements[${i}]`;
    walkSpecExpr(
      stmt,
      stmtShadowed,
      { arities, declaredNames, errors, inConst: false, where },
      true
    );
    for (const ce of findConstReassignments(stmt, where, stmtConsts)) {
      errors.push(ce);
    }
    stmtShadowed = withBindings(stmtShadowed, bindingsFromDecl(stmt));
    applyDeclToConstScope(stmt, stmtConsts);
  }
};

/** Validates a LionModuleSpec's schema keys and all function/constant/class/statement AST expressions against canonical grammar, operator, empty-generic, const-reassignment, dotted-local, bare-nullish, and call-arity rules before compiling TypeScript. */
export const validateSpecAst = (
  spec: LionModuleSpec,
  arities: ReadonlyMap<string, ArityRange>
): readonly string[] => {
  const errors = [...validateSpecSchema(spec)] as string[];
  const declaredNames = collectDeclaredNames(spec);
  const immutableModuleConsts = new Set<string>();
  for (const c of spec.constants ?? []) {
    if (c.mutable !== true) {
      immutableModuleConsts.add(c.name);
    }
  }
  for (const fn of spec.functions ?? []) {
    validateCallable(
      `function ${fn.name}`,
      fn.params,
      fn.body,
      fn.returns,
      arities,
      declaredNames,
      errors,
      immutableModuleConsts
    );
  }
  for (const c of spec.constants ?? []) {
    const cCtx = {
      arities,
      declaredNames,
      errors,
      inConst: true,
      where: `constant ${c.name}`,
    };
    if (c.type !== "string") {
      checkBareNullishLiteral(c.value, cCtx);
    }
    walkSpecExpr(c.value, new Set<string>(), cCtx, false);
    for (const ce of findConstReassignments(
      c.value,
      cCtx.where,
      immutableModuleConsts
    )) {
      errors.push(ce);
    }
  }
  for (const cls of spec.classes ?? []) {
    for (const field of cls.fields ?? []) {
      if (field.init !== undefined) {
        const fCtx = {
          arities,
          declaredNames,
          errors,
          inConst: false,
          where: `field ${cls.name}.${field.name}`,
        };
        if (field.type !== "string" || field.optional === true) {
          checkBareNullishLiteral(field.init, fCtx);
        }
        walkSpecExpr(field.init, new Set<string>(), fCtx, false);
        for (const ce of findConstReassignments(
          field.init,
          fCtx.where,
          immutableModuleConsts
        )) {
          errors.push(ce);
        }
      }
    }
    for (const m of cls.methods ?? []) {
      validateCallable(
        `method ${cls.name}.${m.name}`,
        m.params,
        m.body,
        m.returns,
        arities,
        declaredNames,
        errors,
        immutableModuleConsts
      );
    }
  }
  walkTopLevelStatements(
    spec.statements ?? [],
    immutableModuleConsts,
    declaredNames,
    arities,
    errors
  );
  for (const thm of spec.theorems ?? []) {
    const tWhere = `theorem ${thm.name ?? "unnamed"}`;
    if (thm.goal !== undefined) {
      walkTheoremTypos(thm.goal, tWhere, declaredNames, errors);
    }
    if (thm.spec !== undefined) {
      walkTheoremTypos(thm.spec, tWhere, declaredNames, errors);
    }
  }
  for (const unused of findUnusedSpecSymbols(spec)) {
    errors.push(formatUnusedSpecSymbolDiagnostic(unused));
  }
  for (const unresolved of findUnresolvedSpecConstants(spec)) {
    errors.push(formatUnresolvedSpecConstantDiagnostic(unresolved));
  }
  return errors;
};

const walkTheoremTypos = (
  expr: unknown,
  where: string,
  declaredNames: ReadonlySet<string>,
  errors: string[]
): void => {
  if (!Array.isArray(expr)) {
    if (expr !== null && typeof expr === "object") {
      for (const v of Object.values(expr)) {
        walkTheoremTypos(v, where, declaredNames, errors);
      }
    }
    return;
  }
  if (expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (typeof head === "string") {
    if (SKIP_SPEC_HEADS.has(head)) {
      return;
    }
    if (
      head === "ts/as" ||
      head === "||" ||
      head === "&&" ||
      head === "===" ||
      head === "!==" ||
      head === "?.call" ||
      head === "ts/new" ||
      head === "ts/typeof" ||
      head === "ts/instanceof"
    ) {
      errors.push(
        `${where}: invalid Lion spec operator "${head}" (${INVALID_OPERATOR_HINTS[head]})`
      );
    } else if (head === "number/greaterThanOrEqual") {
      errors.push(
        `${where}: invalid Lion spec operator "number/greaterThanOrEqual" (use ["number/greaterThanOrEqualTo", a, b])`
      );
    } else if (head === "number/lessThanOrEqual") {
      errors.push(
        `${where}: invalid Lion spec operator "number/lessThanOrEqual" (use ["number/lessThanOrEqualTo", a, b])`
      );
    } else if (
      expr.length > 1 &&
      (head === ".call" ||
        head === "." ||
        head === "?." ||
        head === "ts/opt-mcall" ||
        head === "ts/call" ||
        head === "ts/opt-call" ||
        head === "ts/call-t")
    ) {
      const recv = expr[1];
      if (
        typeof recv === "string" &&
        Object.hasOwn(BARE_GLOBAL_HINTS, recv as string) &&
        !declaredNames.has(recv as string)
      ) {
        errors.push(
          `${where}: bare global "${recv as string}" in "${head}" emits a string literal — wrap it as ["global", "${recv as string}"]`
        );
      }
    }
  }
  for (let i = 1; i < expr.length; i += 1) {
    walkTheoremTypos(expr[i], where, declaredNames, errors);
  }
};

/** Fast pre-extract JSON and Lion spec DSL linter (zero Lion core load, zero theorem proving) that catches invalid JSON and common spec operator typos (ts/as, ||, bare global in .call, schema/AST errors) before full extraction. */
export const precheckSpecJsonText = (
  rawText: string,
  specRelPath: string
): readonly string[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return [
      `${specRelPath}: invalid JSON (${msg}) — fix JSON syntax before running \`bun run extract\``,
    ];
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [`${specRelPath}: spec root must be a JSON object`];
  }
  const rec = parsed as Record<string, unknown>;
  const normalized = {
    ...rec,
    functions: Array.isArray(rec.functions) ? rec.functions : [],
    theorems: Array.isArray(rec.theorems) ? rec.theorems : [],
  } as unknown as LionModuleSpec;
  const errors = validateSpecAst(normalized, new Map<string, ArityRange>());
  const prefix = `${specRelPath}:`;
  return errors.map((e: string) =>
    e.startsWith(prefix) ? e : `${specRelPath}: ${e}`
  );
};

const SPECIAL_WALKERS: Readonly<Record<string, SpecialWalker>> = {
  ".": walkDotForm,
  ".call": walkDotForm,
  "?.": walkDotForm,
  "??": walkNullishCoalesceForm,
  as: walkAsForm,
  begin: walkBeginForm,
  block: (expr, shadowed, ctx) => walkSequential(expr.slice(1), shadowed, ctx),
  cond: (expr, shadowed, ctx, inStmtPos) =>
    walkBranches(expr.slice(1), shadowed, ctx, inStmtPos),
  define: walkBindingValueForm,
  "define-destr": walkBindingValueForm,
  "effect/gen": (expr, shadowed, ctx) =>
    walkSequential(
      expr.slice(1),
      shadowed,
      ctx.inConst
        ? {
            arities: ctx.arities,
            declaredNames: ctx.declaredNames,
            errors: ctx.errors,
            inConst: false,
            where: ctx.where,
          }
        : ctx
    ),
  "effect/gen-self": walkEffectGenSelfForm,
  for: walkForForm,
  "for-of": walkForOfForm,
  "for-range": walkForRangeForm,
  if: walkIfForm,
  instanceof: walkExprTypeSlotForm,
  lambda: walkLambdaForm,
  let: walkBindingValueForm,
  "let-decl": () => undefined,
  "let-destr": walkBindingValueForm,
  "map/from": walkExprTypeSlotForm,
  "map/new": walkCollectionNewForm,
  "new": walkNewForm,
  "object/spread": (expr, shadowed, ctx) =>
    walkObjectSpread(expr.slice(1), shadowed, ctx),
  return: walkReturnForm,
  "set!": walkBindingValueForm,
  "set-prop!": walkSetPropForm,
  "set/from": walkExprTypeSlotForm,
  "set/new": walkCollectionNewForm,
  switch: walkSwitchForm,
  try: walkTryForm,
  "try-finally": (expr, shadowed, ctx) => {
    walkSpecExpr(expr[1], shadowed, ctx, true);
    return walkSpecExpr(expr[2], shadowed, ctx, true);
  },
  "ts/async-lambda": walkLambdaForm,
  "ts/call-t": walkTypeArgForm,
  "ts/fn": walkLambdaForm,
  "ts/gen": walkLambdaForm,
  "ts/inst": walkTypeArgForm,
  "ts/opt-mcall": walkDotForm,
  "ts/satisfies": walkAsForm,
  "weakmap/new": walkCollectionNewForm,
  while: walkWhileForm,
  "for-await": walkForOfForm,
};

export const SPECIAL_WALKER_HEADS: ReadonlySet<string> = new Set(
  Object.keys(SPECIAL_WALKERS)
);
