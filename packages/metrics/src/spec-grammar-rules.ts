// Generated from specs/metrics/spec-grammar-rules.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical Lion spec authoring guard tables, whole-class spec schema validator, empty-generic collection guard, and actionable diagnostic formatters for extract-ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { nearestNameInSorted } from "@lionlang/core/evaluation/edit-distance-kernel";

export const INVALID_OPERATOR_HINTS: Readonly<Record<string, string>> = { "!": "use [\"not\", x]", "!=": "use [\"not\", [\"=\", a, b]]", "!==": "use [\"not\", [\"=\", a, b]]", "&&": "use [\"and\", ...]", "==": "use [\"=\", a, b]", "===": "use [\"=\", a, b]", "array/spread": "use [\"array/make\", [\"spread\", ...]]", "||": "use [\"or\", ...]" };

export const BARE_GLOBAL_HINTS: Readonly<Record<string, string>> = { "Array": "use [\"ts/call\", [\"global\", \"Array\"], ...]", "BigInt": "use [\"ts/call\", [\"global\", \"BigInt\"], ...]", "Boolean": "use [\"ts/call\", [\"global\", \"Boolean\"], ...]", "Date": "use [\"new\", \"Date\", ...] or [\"ts/call\", [\"global\", \"Date\"], ...]", "Error": "use [\"new\", \"Error\", ...] or [\"ts/call\", [\"global\", \"Error\"], ...]", "JSON": "use [\".call\", [\"global\", \"JSON\"], ...]", "Map": "use [\"new\", \"Map\", ...]", "Math": "use [\".call\", [\"global\", \"Math\"], ...]", "Number": "use [\"ts/call\", [\"global\", \"Number\"], ...]", "Object": "use [\"ts/call\", [\"global\", \"Object\"], ...]", "Promise": "use [\"new\", \"Promise\", ...] or [\".call\", [\"global\", \"Promise\"], ...]", "RangeError": "use [\"new\", \"RangeError\", ...]", "RegExp": "use [\"new\", \"RegExp\", ...] or [\"regex\", pattern, flags]", "Set": "use [\"new\", \"Set\", ...]", "String": "use [\"ts/call\", [\"global\", \"String\"], ...]", "Symbol": "use [\"ts/call\", [\"global\", \"Symbol\"], ...]", "TextDecoder": "use [\"new\", \"TextDecoder\", ...]", "TextEncoder": "use [\"new\", \"TextEncoder\", ...]", "TypeError": "use [\"new\", \"TypeError\", ...]", "Uint8Array": "use [\"new\", \"Uint8Array\", ...]", "WeakMap": "use [\"new\", \"WeakMap\", ...]", "WeakSet": "use [\"new\", \"WeakSet\", ...]" };

export const JS_RESERVED_KEYWORD_HINTS: Readonly<Record<string, string>> = { "case": "use [\"switch\", expr, [caseVal, body], [\"default\", fallback]]", "catch": "use [\"try\", body, \"err\", handler]", "class": "declare classes via the spec's top-level \"classes\" array", "const": "use [\"define\", name, value]", "debugger": "not supported in Lion specs", "default": "use [\"default\", body] inside a [\"switch\", ...] branch", "delete": "use [\"object/remove\", obj, key] or [\"map/delete!\", m, k]", "do": "use [\"while\", cond, body]", "else": "use [\"else\", value] inside [\"cond\", ...] or 4-arg [\"if\", test, then, else]", "enum": "declare union types via the spec's top-level \"types\" map", "export": "set \"export\": true on the spec function/constant entry", "extends": "declare inheritance in the spec's top-level \"classes\" or \"interfaces\" metadata", "finally": "use [\"try\", body, \"err\", handler]", "function": "use [\"lambda\", [params...], body] or [\"ts/fn\", [params...], body]", "implements": "declare interface conformance in the spec's top-level \"classes\" metadata", "import": "declare imports in the spec's top-level \"imports\" array", "interface": "declare interfaces in the spec's top-level \"interfaces\" map", "package": "not a valid Lion spec operator", "private": "set \"export\": false on the spec function/constant entry", "protected": "not a valid Lion spec operator", "public": "set \"export\": true on the spec function/constant entry", "static": "declare static members via the spec's top-level \"classes\" metadata", "var": "use [\"let\", name, value] for mutable bindings or [\"define\", name, value] for const", "void": "use [\"undefined\"] instead of void", "with": "not supported in strict TypeScript" };

export const EXTRA_SLASH_OPERATORS: readonly string[] = ["array/pop!", "array/push!", "array/set!", "array/sort-by", "bigint/from", "effect/fail", "effect/flatMap", "effect/forEach", "effect/gen", "effect/gen-self", "effect/map", "effect/succeed", "effect/suspend", "effect/sync", "effect/try", "effect/void", "map/clear!", "map/delete!", "map/entries", "map/from", "map/get", "map/has?", "map/keys", "map/new", "map/set!", "map/size", "map/values", "number/fromBigint", "number/isFinite", "number/isSafeInteger", "object/spread", "set/add!", "set/delete!", "set/from", "set/has?", "set/new", "set/size", "set/values", "ts/async-lambda", "ts/await", "ts/bigint", "ts/call", "ts/call-t", "ts/fn", "ts/gen", "ts/inst", "ts/opt-call", "ts/opt-index", "ts/opt-mcall", "ts/satisfies", "weakmap/new"];

const IDENT_TOKEN_REGEX = /[A-Za-z_$][A-Za-z0-9_$]*/g;

const LEADING_DOTS_REGEX = /^\.\.\./;

const TRAILING_OPT_REGEX = /\?$/;

export const STATEMENT_IN_EXPR_HINTS: Readonly<Record<string, string>> = { "block": "use [\"begin\", ...] when an expression value is needed, or place [\"block\", ...] in statement position", "define": "place [\"define\", name, value] directly as a statement inside [\"begin\", ...] or [\"block\", ...]", "if": "use [\"cond\", [test, thenExpr], [\"else\", elseExpr]] in expression position", "let": "place [\"let\", name, value] directly as a statement inside [\"begin\", ...] or [\"block\", ...]" };

export const EMPTY_GENERIC_COLLECTIONS: Readonly<Record<string, string>> = { "Map": "Map<K, V>", "Set": "Set<T>", "WeakMap": "WeakMap<K, V>", "WeakSet": "WeakSet<T>" };

export const SPEC_SCHEMA_ALLOWED_KEYS: Readonly<Record<string, readonly string[]>> = { "barrel": ["entries", "registries"], "barrelEntry": ["export", "from", "key", "reExportNames", "reExportTypeNames", "registry"], "barrelRegistry": ["doc", "kind", "name", "type"], "class": ["abstract", "afterFunctions", "doc", "export", "extends", "fields", "implements", "methods", "name", "typeParams"], "classField": ["doc", "init", "modifiers", "name", "optional", "type"], "classMethod": ["async", "body", "doc", "generator", "kind", "localNames", "modifiers", "name", "params", "returns", "runtimeOnly", "typeParams"], "constant": ["afterFunctions", "doc", "export", "mutable", "name", "numericMode", "runtimeOnly", "type", "value"], "function": ["async", "body", "doc", "export", "functionDecl", "generator", "localNames", "name", "nullAsUndefined", "numericMode", "params", "returns", "runtimeOnly", "typeParams"], "import": ["from", "fromSpec", "lionAliases", "names", "typeNames"], "module": ["barrel", "classes", "constants", "description", "dynamicTypes", "exportNames", "fileDirectives", "functions", "imports", "interfaces", "module", "numericMode", "reExports", "registerIn", "statements", "target", "theorems", "tier", "types"], "reExport": ["from", "names", "typeNames"], "registerIn": ["barrel", "export", "key", "reExportNames", "reExportTypeNames", "registry"], "theorem": ["goal", "kind", "name", "spec"] };

export const SPEC_SCHEMA_KEY_HINTS: Readonly<Record<string, string>> = { "import.default": "LionImportSpec only supports named imports (\"names\" / \"typeNames\"); import named exports instead of a default import", "import.namespace": "LionImportSpec only supports named imports (\"names\" / \"typeNames\"); import named exports instead of a namespace import", "theorem.quantified": "use \"goal\" for theorem statements (e.g. [\"not\", [\"exists\", [...], ...]])", "theorem.statement": "use \"goal\" instead of \"statement\"", "function.returnType": "use \"returns\" instead of \"returnType\"", "function.exported": "use \"export\" instead of \"exported\"", "constant.exported": "use \"export\" instead of \"exported\"" };

export const extractBoundNames = (raw: unknown): readonly string[] => {
  if ((typeof raw) === "string") {
    {
      const cleaned = (raw.replace(LEADING_DOTS_REGEX, "")).replace(TRAILING_OPT_REGEX, "");
      return cleaned.match(IDENT_TOKEN_REGEX) ?? [];
    }
  }
  if (Array.isArray(raw) && (raw.length > 0)) {
    {
      if ((raw[0] === "destr") && Array.isArray(raw[2])) {
        return raw[2].flatMap(extractBoundNames);
      }
      if ((typeof raw[0]) === "string") {
        return extractBoundNames(raw[0]);
      }
    }
  }
  return [];
};

export const bindingsFromDecl = (item: unknown): readonly string[] => {
  if (!(Array.isArray(item)) || (item.length < 2)) {
    return [];
  }
  if ((item[0] === "define") || (item[0] === "let")) {
    return extractBoundNames(item[1]);
  }
  if (((item[0] === "define-destr") || (item[0] === "let-destr")) && Array.isArray(item[2])) {
    return item[2].flatMap(extractBoundNames);
  }
  return [];
};

export const formatArityRange = (range: readonly [number, number]): string => {
  const min = range[0];
  const max = range[1];
  if (!(Number.isFinite(max))) {
    return `${min}+`;
  }
  return min === max ? `${min}` : `${min}..${max}`;
};

export const formatStatementInExprError = (where: string, head: string): string => {
  const hint = STATEMENT_IN_EXPR_HINTS[head] ?? "move this statement into a [\"begin\", ...] or [\"block\", ...] body";
  return `${where}: statement-only form "${head}" cannot be used in expression position (${hint})`;
};

export const formatUnknownSpecOperatorError = (where: string, head: string, suggestion: string | null): string =>
  suggestion !== null ? `${where}: unknown Lion spec operator "${head}" (did you mean "${suggestion}"?)` : `${where}: unknown Lion spec operator "${head}" (not in extract-ts-core SUPPORTED_SPEC_OPERATORS)`;

const checkObjectKeys = (section: string, where: string, obj: unknown, errors: string[]): void => {
  if (((typeof obj) !== "object") || (obj === null) || Array.isArray(obj)) {
    return;
  }
  const allowed = SPEC_SCHEMA_ALLOWED_KEYS[section];
  if (allowed === undefined) {
    return;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    {
      if (allowed.includes(key)) {
        continue;
      }
      const hintKey = `${section}.${key}`;
      const explicitHint = SPEC_SCHEMA_KEY_HINTS[hintKey];
      if (explicitHint !== undefined) {
        {
          errors.push(`${where}: unknown ${section} key "${key}" (${explicitHint})`);
          continue;
        }
      }
      const suggestion = nearestNameInSorted(key, allowed, 3);
      const suffix = suggestion !== null ? ` (did you mean "${suggestion}"?)` : ` (allowed: ${allowed.join(", ")})`;
      errors.push(`${where}: unknown ${section} key "${key}"${suffix}`);
    }
  }
};

const checkArraySectionKeys = (section: string, label: string, items: unknown, errors: string[]): void => {
  if (!(Array.isArray(items))) {
    return;
  }
  for (let i = 0; i < items.length; i += 1) {
    {
      const item = items[i];
      checkObjectKeys(section, `${label}[${i}]`, item, errors);
    }
  }
};

/** Validates keys across every declaration section of a LionModuleSpec against canonical allowed-key tables with hints and edit-distance suggestions. */
export const validateSpecSchema = (spec: unknown): readonly string[] => {
  const errors = [] as string[];
  if (((typeof spec) !== "object") || (spec === null) || Array.isArray(spec)) {
    return errors;
  }
  const rec = spec as Record<string, unknown>;
  checkObjectKeys("module", "spec", rec, errors);
  checkArraySectionKeys("import", "imports", rec.imports, errors);
  checkArraySectionKeys("constant", "constants", rec.constants, errors);
  checkArraySectionKeys("function", "functions", rec.functions, errors);
  checkArraySectionKeys("theorem", "theorems", rec.theorems, errors);
  checkArraySectionKeys("reExport", "reExports", rec.reExports, errors);
  checkArraySectionKeys("registerIn", "registerIn", rec.registerIn, errors);
  const barrel = rec.barrel;
  if (((typeof barrel) === "object") && (barrel !== null) && !(Array.isArray(barrel))) {
    {
      const bRec = barrel as Record<string, unknown>;
      checkObjectKeys("barrel", "barrel", bRec, errors);
      checkArraySectionKeys("barrelEntry", "barrel.entries", bRec.entries, errors);
      checkArraySectionKeys("barrelRegistry", "barrel.registries", bRec.registries, errors);
    }
  }
  const classes = rec.classes;
  if (Array.isArray(classes)) {
    {
      checkArraySectionKeys("class", "classes", classes, errors);
      for (let i = 0; i < classes.length; i += 1) {
        {
          const cls = classes[i];
          if (((typeof cls) !== "object") || (cls === null) || Array.isArray(cls)) {
            continue;
          }
          const cRec = cls as Record<string, unknown>;
          checkArraySectionKeys("classField", `classes[${i}].fields`, cRec.fields, errors);
          checkArraySectionKeys("classMethod", `classes[${i}].methods`, cRec.methods, errors);
        }
      }
    }
  }
  return errors;
};

/** Returns a diagnostic when a ["new", ctor, arg] form passes an empty array literal to an unparameterized generic collection (Set, Map, WeakSet, WeakMap), which infers never-typed elements under strict TypeScript. */
export const checkUntypedEmptyCollection = (where: string, expr: readonly unknown[]): string | undefined => {
  if (expr.length !== 3) {
    return undefined;
  }
  const ctor = expr[1];
  if ((typeof ctor) !== "string") {
    return undefined;
  }
  const typedForm = EMPTY_GENERIC_COLLECTIONS[ctor];
  if (typedForm === undefined) {
    return undefined;
  }
  const arg = expr[2];
  if (!(Array.isArray(arg))) {
    return undefined;
  }
  const isEmptyArrayMake = (arg.length === 1) && (arg[0] === "array/make");
  const isEmptyQuoteArray = (arg.length === 2) && (arg[0] === "quote") && Array.isArray(arg[1]) && (((arg[1] as readonly unknown[])).length === 0);
  if (isEmptyArrayMake || isEmptyQuoteArray) {
    return `${where}: untyped ["new", "${ctor}", []] infers never-typed elements under strict TypeScript (use ["new", "${typedForm}"] without an empty array argument)`;
  }
  return undefined;
};
