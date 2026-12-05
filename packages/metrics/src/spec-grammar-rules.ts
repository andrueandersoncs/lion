// Generated from specs/metrics/spec-grammar-rules.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical Lion spec authoring guard tables, whole-class spec schema validator, empty-generic collection guard, and actionable diagnostic formatters for extract-ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { nearestNameInSorted } from "@lionlang/core/evaluation/edit-distance-kernel";
import { type LionModuleSpec, STATEMENT_ONLY_FORMS, SUPPORTED_SPEC_OPERATORS } from "./extract-ts-core.ts";

interface WalkContext {
  readonly arities: ReadonlyMap<string, ArityRange>;
  readonly declaredNames: ReadonlySet<string>;
  readonly errors: string[];
  readonly inConst: boolean;
  readonly returns?: string | undefined;
  readonly where: string;
}

export type ArityRange = readonly [number, number];

type SpecialWalker = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext, inStmtPos: boolean) => void;

export const INVALID_OPERATOR_HINTS: Readonly<Record<string, string>> = { "!": "use [\"not\", x]", "!==": "use [\"!=\", a, b]", "%": "use [\"number/remainder\", a, b]", "&": "use [\"bit/and\", a, b]", "&&": "use [\"and\", ...]", "*": "use [\"number/multiply\", a, b]", "**": "use [\"number/power\", a, b]", "+": "use [\"number/add\", a, b]", "-": "use [\"number/subtract\", a, b]", "...": "use [\"spread\", expr] inside [\"array/make\", ...] (dot-dot-dot is only valid as an entry inside [\"object/spread\", ...])", "/": "use [\"number/divide\", a, b]", "<": "use [\"number/lessThan\", a, b]", "<<": "use [\"bit/shl\", a, b]", "<=": "use [\"number/lessThanOrEqualTo\", a, b]", "==": "use [\"=\", a, b]", "===": "use [\"=\", a, b]", ">": "use [\"number/greaterThan\", a, b]", ">=": "use [\"number/greaterThanOrEqualTo\", a, b]", ">>": "use [\"bit/shr\", a, b]", ">>>": "use [\"bit/ushr\", a, b]", "^": "use [\"bit/xor\", a, b]", "array/append": "use [\"array/concat\", a, b]", "array/contains?": "use [\"array/includes?\", arr, item]", "array/get": "use [\"index\", arr, i] or [\"array/at\", arr, i]", "array/len": "use [\"array/length\", arr]", "array/pop": "use [\"array/pop!\", arr]", "array/push": "use [\"array/push!\", arr, item]", "array/set": "use [\"array/set!\", arr, i, value]", "array/spread": "use [\"array/make\", [\"spread\", ...]]", "define-mut": "use [\"let\", name, value]", "eq?": "use [\"value/equals?\", a, b]", "for-each": "use [\"for-of\", item, iterable, body]", "is-array": "use [\"value/array?\", x] or [\".call\", [\"global\", \"Array\"], \"isArray\", x]", "map/clear": "use [\"map/clear!\", m]", "map/delete": "use [\"map/delete!\", m, k]", "map/has": "use [\"map/has?\", m, k]", "map/set": "use [\"map/set!\", m, k, v]", "mut": "use [\"let\", name, value]", "neq": "use [\"!=\", a, b]", "nil?": "use [\"value/null?\", x]", "not-equals": "use [\"not\", [\"value/equals?\", a, b]]", "not=": "use [\"!=\", a, b]", "null?": "use [\"value/null?\", x]", "number/div": "use [\"number/divide\", a, b]", "number/eq": "use [\"number/equals?\", a, b]", "number/gt": "use [\"number/greaterThan\", a, b]", "number/gte": "use [\"number/greaterThanOrEqualTo\", a, b]", "number/lt": "use [\"number/lessThan\", a, b]", "number/lte": "use [\"number/lessThanOrEqualTo\", a, b]", "number/minus": "use [\"number/subtract\", a, b]", "number/mul": "use [\"number/multiply\", a, b]", "number/neg": "use [\"number/negate\", x] or [\"number/subtract\", 0, x]", "number/plus": "use [\"number/add\", a, b]", "object/has": "use [\"object/has?\", obj, k]", "set": "use [\"set!\", name, value]", "set/add": "use [\"set/add!\", s, v]", "set/delete": "use [\"set/delete!\", s, v]", "set/has": "use [\"set/has?\", s, v]", "string/append": "use [\"string/concat\", a, b]", "string/contains?": "use [\"string/includes\", s, sub]", "string/ends-with?": "use [\"string/endsWith\", s, suffix]", "string/equals": "use [\"string/equals?\", a, b] or [\"=\", a, b]", "string/len": "use [\"string/length\", s]", "string/starts-with?": "use [\"string/startsWith\", s, prefix]", "string/substr": "use [\"string/slice\", s, start, end]", "string/substring": "use [\"string/slice\", s, start, end]", "string/trimEnd": "use [\".call\", s, \"trimEnd\"]", "string/trimStart": "use [\".call\", s, \"trimStart\"]", "tpl": "use [\"template\", ...]", "ts/in": "use [\"in-op\", key, obj] or [\"object/has?\", obj, key]", "ts/instanceof": "use [\"instanceof\", value, Ctor]", "ts/new": "use [\"new\", Ctor, ...]", "ts/return": "use [\"return\", value]", "ts/throw": "use [\"throw\", err]", "ts/typeof": "use [\"typeof\", x] or [\"value/string?\", x] / [\"value/number?\", x] / [\"value/boolean?\", x]", "ts/void": "use [\"undefined\"]", "value/eq?": "use [\"value/equals?\", a, b]", "value/not-equals?": "use [\"not\", [\"value/equals?\", a, b]]", "|": "use [\"bit/or\", a, b]", "||": "use [\"or\", ...]", "~": "use [\"bit/not\", x]" };

export const BARE_GLOBAL_HINTS: Readonly<Record<string, string>> = { "Array": "use [\"ts/call\", [\"global\", \"Array\"], ...]", "BigInt": "use [\"ts/call\", [\"global\", \"BigInt\"], ...]", "Boolean": "use [\"ts/call\", [\"global\", \"Boolean\"], ...]", "Buffer": "use [\".call\", [\"global\", \"Buffer\"], ...]", "Date": "use [\"new\", \"Date\", ...] or [\"ts/call\", [\"global\", \"Date\"], ...]", "Error": "use [\"new\", \"Error\", ...] or [\"ts/call\", [\"global\", \"Error\"], ...]", "JSON": "use [\".call\", [\"global\", \"JSON\"], ...]", "Map": "use [\"new\", \"Map\", ...]", "Math": "use [\".call\", [\"global\", \"Math\"], ...]", "Number": "use [\"ts/call\", [\"global\", \"Number\"], ...]", "Object": "use [\"ts/call\", [\"global\", \"Object\"], ...]", "Promise": "use [\"new\", \"Promise\", ...] or [\".call\", [\"global\", \"Promise\"], ...]", "RangeError": "use [\"new\", \"RangeError\", ...]", "RegExp": "use [\"new\", \"RegExp\", ...] or [\"regex\", pattern, flags]", "Set": "use [\"new\", \"Set\", ...]", "String": "use [\"ts/call\", [\"global\", \"String\"], ...]", "Symbol": "use [\"ts/call\", [\"global\", \"Symbol\"], ...]", "TextDecoder": "use [\"new\", \"TextDecoder\", ...]", "TextEncoder": "use [\"new\", \"TextEncoder\", ...]", "TypeError": "use [\"new\", \"TypeError\", ...]", "Uint8Array": "use [\"new\", \"Uint8Array\", ...]", "WeakMap": "use [\"new\", \"WeakMap\", ...]", "WeakSet": "use [\"new\", \"WeakSet\", ...]" };

export const JS_RESERVED_KEYWORD_HINTS: Readonly<Record<string, string>> = { "await": "use [\"ts/await\", expr] inside an async spec function", "case": "use [\"switch\", expr, [caseVal, body], [\"default\", fallback]]", "catch": "use [\"try\", body, \"err\", handler]", "class": "declare classes via the spec's top-level \"classes\" array", "const": "use [\"define\", name, value]", "debugger": "not supported in Lion specs", "default": "use [\"default\", body] inside a [\"switch\", ...] branch", "delete": "use [\"object/remove\", obj, key] or [\"map/delete!\", m, k]", "do": "use [\"while\", cond, body]", "else": "use [\"else\", value] inside [\"cond\", ...] or 4-arg [\"if\", test, then, else]", "enum": "declare union types via the spec's top-level \"types\" map", "export": "set \"export\": true on the spec function/constant entry", "extends": "declare inheritance in the spec's top-level \"classes\" or \"interfaces\" metadata", "false": "use boolean literal false rather than calling [\"false\", ...]", "finally": "use [\"try\", body, \"err\", handler]", "function": "use [\"lambda\", [params...], body] or [\"ts/fn\", [params...], body]", "implements": "declare interface conformance in the spec's top-level \"classes\" metadata", "import": "declare imports in the spec's top-level \"imports\" array", "in": "use [\"object/has?\", obj, key] or [\"for-of\", ...] instead of JS in", "interface": "declare interfaces in the spec's top-level \"interfaces\" map", "package": "not a valid Lion spec operator", "private": "set \"export\": false on the spec function/constant entry", "protected": "not a valid Lion spec operator", "public": "set \"export\": true on the spec function/constant entry", "static": "declare static members via the spec's top-level \"classes\" metadata", "this": "reference \"this\" as an identifier or property target ([ \".\", \"this\", ... ]), not a call head", "true": "use boolean literal true rather than calling [\"true\", ...]", "var": "use [\"let\", name, value] for mutable bindings or [\"define\", name, value] for const", "void": "use [\"undefined\"] instead of void", "with": "not supported in strict TypeScript" };

export const EXTRA_SLASH_OPERATORS: readonly string[] = ["array/pop!", "array/push!", "array/set!", "array/sort-by", "bigint/from", "effect/fail", "effect/flatMap", "effect/forEach", "effect/gen", "effect/gen-self", "effect/map", "effect/succeed", "effect/suspend", "effect/sync", "effect/try", "effect/void", "func/raise", "map/clear!", "map/delete!", "map/entries", "map/from", "map/get", "map/has?", "map/keys", "map/new", "map/set!", "map/size", "map/values", "number/fromBigint", "number/isFinite", "number/isSafeInteger", "object/spread", "set/add!", "set/delete!", "set/from", "set/has?", "set/new", "set/size", "set/values", "ts/async-lambda", "ts/await", "ts/bigint", "ts/call", "ts/call-t", "ts/fn", "ts/gen", "ts/inst", "ts/opt-call", "ts/opt-index", "ts/opt-mcall", "ts/satisfies", "weakmap/new"];

const IDENT_TOKEN_REGEX = /[A-Za-z_$][A-Za-z0-9_$]*/g;

const LEADING_DOTS_REGEX = /^\.\.\./;

const TRAILING_OPT_REGEX = /\?$/;

export const STATEMENT_IN_EXPR_HINTS: Readonly<Record<string, string>> = { "block": "use [\"begin\", ...] when an expression value is needed, or place [\"block\", ...] in statement position", "define": "place [\"define\", name, value] directly as a statement inside [\"begin\", ...] or [\"block\", ...]", "if": "2-argument if without an else branch is statement-only (provide an else expression [\"if\", test, thenExpr, elseExpr])", "let": "place [\"let\", name, value] directly as a statement inside [\"begin\", ...] or [\"block\", ...]" };

export const EMPTY_GENERIC_COLLECTIONS: Readonly<Record<string, string>> = { "Map": "Map<K, V>", "Set": "Set<T>", "WeakMap": "WeakMap<K, V>", "WeakSet": "WeakSet<T>" };

export const SPEC_SCHEMA_ALLOWED_KEYS: Readonly<Record<string, readonly string[]>> = { "barrel": ["entries", "registries"], "barrelEntry": ["export", "from", "key", "reExportNames", "reExportTypeNames", "registry"], "barrelRegistry": ["doc", "kind", "name", "type"], "class": ["abstract", "afterFunctions", "doc", "export", "extends", "fields", "implements", "methods", "name", "typeParams"], "classField": ["doc", "init", "modifiers", "name", "optional", "type"], "classMethod": ["async", "body", "doc", "generator", "kind", "localNames", "modifiers", "name", "params", "returns", "runtimeOnly", "typeParams"], "constant": ["afterFunctions", "doc", "export", "mutable", "name", "numericMode", "runtimeOnly", "type", "value"], "function": ["async", "body", "doc", "export", "functionDecl", "generator", "localNames", "name", "nullAsUndefined", "numericMode", "params", "returns", "runtimeOnly", "typeParams"], "import": ["defaultName", "from", "fromSpec", "lionAliases", "names", "typeNames"], "module": ["barrel", "classes", "constants", "description", "dynamicTypes", "exportNames", "fileDirectives", "functions", "imports", "interfaces", "module", "numericMode", "reExports", "registerIn", "statements", "target", "theorems", "tier", "types"], "reExport": ["from", "names", "typeNames"], "registerIn": ["barrel", "export", "key", "reExportNames", "reExportTypeNames", "registry"], "theorem": ["goal", "kind", "name", "spec"] };

export const SPEC_SCHEMA_KEY_HINTS: Readonly<Record<string, string>> = { "import.default": "LionImportSpec only supports named imports (\"names\" / \"typeNames\"); import named exports instead of a default import", "import.namespace": "LionImportSpec only supports named imports (\"names\" / \"typeNames\"); import named exports instead of a namespace import", "import.typeOnly": "use \"typeNames\" instead of \"typeOnly\"", "module.constantsAfter": "set \"afterFunctions\": true on each constant entry inside \"constants\" instead of \"constantsAfter\"", "theorem.assert": "use \"goal\" instead of \"assert\"", "theorem.claim": "use \"goal\" instead of \"claim\"", "theorem.expr": "use \"goal\" instead of \"expr\"", "theorem.formula": "use \"goal\" instead of \"formula\"", "theorem.prop": "use \"goal\" instead of \"prop\"", "theorem.property": "use \"goal\" instead of \"property\"", "theorem.quantified": "use \"goal\" for theorem statements (e.g. [\"not\", [\"exists\", [...], ...]])", "theorem.statement": "use \"goal\" instead of \"statement\"", "theorem.vars": "use \"goal\": [\"not\", [\"exists\", [[\"?x\", \"value/integer?\"]], ...]] instead of \"vars\"", "function.returnType": "use \"returns\" instead of \"returnType\"", "function.exported": "use \"export\" instead of \"exported\"", "constant.exported": "use \"export\" instead of \"exported\"" };

export const SPEC_SCHEMA_ALLOWED_ENUMS: Readonly<Record<string, readonly string[]>> = { "barrelRegistry.kind": ["array", "record"], "classMethod.kind": ["constructor", "get", "method", "set"], "constant.numericMode": ["bigint", "number"], "function.numericMode": ["bigint", "number"], "module.numericMode": ["bigint", "number"], "module.tier": ["compiled-module", "verified-kernel"], "theorem.kind": ["calc", "invariant", "prove"] };

export const SPEC_SCHEMA_ENUM_HINTS: Readonly<Record<string, string>> = { "barrelRegistry.kind=list": "use \"array\" instead of \"list\"", "barrelRegistry.kind=map": "use \"record\" instead of \"map\"", "barrelRegistry.kind=object": "use \"record\" instead of \"object\"", "classMethod.kind=ctor": "use \"constructor\" instead of \"ctor\"", "classMethod.kind=getter": "use \"get\" instead of \"getter\"", "classMethod.kind=setter": "use \"set\" instead of \"setter\"", "module.tier=kernel": "use \"verified-kernel\" instead of \"kernel\"", "module.tier=module": "use \"compiled-module\" instead of \"module\"" };

const SUPPORTED_SPEC_OPERATOR_SET: ReadonlySet<string> = new Set(SUPPORTED_SPEC_OPERATORS);

const IDENT_HEAD_REGEX: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export const VALID_SYMBOLIC_SPEC_HEADS: ReadonlySet<string> = new Set(["!=", ".", ".call", "=", "?.", "??", "define-destr", "for-of", "for-range", "in-op", "let-decl", "let-destr", "set!", "set-index!", "set-prop!", "yield*"]);

const GENERIC_CALL_HEAD_REGEX: RegExp = /^([A-Za-z_$][A-Za-z0-9_$.]*)<(.+)>$/;

const IMPORT_ALIAS_SPLIT_REGEX: RegExp = /\s+as\s+/;

const DOTTED_IDENT_REGEX: RegExp = /^([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)$/;

const SKIP_SPEC_HEADS: ReadonlySet<string> = new Set(["global", "null", "quote", "raw", "regex", "ts/bigint", "undefined"]);

const FUNCTION_BOUNDARY_HEADS: ReadonlySet<string> = new Set(["effect/gen", "effect/gen-self", "lambda", "ts/async-lambda", "ts/fn", "ts/gen"]);

export const HYPHENATED_SPEC_HEADS: readonly string[] = ["define-destr", "for-of", "for-await", "for-range", "in-op", "let-decl", "let-destr", "set-index!", "set-prop!"];

const HYPHENATED_SPEC_HEAD_SET: ReadonlySet<string> = new Set(HYPHENATED_SPEC_HEADS);

const CONSTANT_BUILTIN_HEADS: ReadonlySet<string> = new Set([...(SUPPORTED_SPEC_OPERATORS), ".", "?. ", "?.", ".call", "?.call", "index", "as", "typeof", "instanceof", "void", "delete", "spread", "...", "??", "?", "and", "or", "not", "+", "-", "*", "/", "%", "=", "<", "<=", ">", ">=", "in-op", "kv", "prop", "obj", "record", "template", "global", "new", "cond", "else", "begin", "quote", "regex", "undefined", "null", "lambda", "ts/fn", "ts/gen", "ts/async-lambda", "yield", "yield*", "await", "return"]);

const CONTROL_FLOW_HEADS: ReadonlySet<string> = new Set(["break", "continue", "return"]);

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

/** Returns every canonical SUPPORTED_SPEC_OPERATORS entry sharing head's `<namespace>/` prefix (or empty array if none). */
export const operatorsInNamespace = (head: string): readonly string[] => {
  const slash = head.indexOf("/");
  if (slash <= 0) {
    return [];
  }
  const prefix = head.slice(0, (slash + 1));
  const matches = [] as string[];
  for (const op of SUPPORTED_SPEC_OPERATORS) {
    if (op.startsWith(prefix)) {
      matches.push(op);
    }
  }
  return matches;
};

export const formatUnknownSpecOperatorError = (where: string, head: string, suggestion: string | null): string => {
  if (suggestion !== null) {
    return `${where}: unknown Lion spec operator "${head}" (did you mean "${suggestion}"?)`;
  }
  const inNamespace = operatorsInNamespace(head);
  if (inNamespace.length > 0) {
    {
      const slash = head.indexOf("/");
      const prefix = head.slice(0, (slash + 1));
      return `${where}: unknown Lion spec operator "${head}" (available ${prefix}* operators: ${inNamespace.join(", ")})`;
    }
  }
  return `${where}: unknown Lion spec operator "${head}" (not in extract-ts-core SUPPORTED_SPEC_OPERATORS)`;
};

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
      const fieldKey = `${section}.${key}`;
      if (allowed.includes(key)) {
        {
          const allowedEnum = SPEC_SCHEMA_ALLOWED_ENUMS[fieldKey];
          if (allowedEnum === undefined) {
            continue;
          }
          const enumVal = rec[key];
          if (enumVal === undefined) {
            continue;
          }
          if (((typeof enumVal) === "string") && allowedEnum.includes(enumVal)) {
            continue;
          }
          const enumHint = (typeof enumVal) === "string" ? SPEC_SCHEMA_ENUM_HINTS[`${fieldKey}=${enumVal}`] : undefined;
          const enumSuffix = enumHint !== undefined ? ` (${enumHint})` : (() => {
  const enumSuggestion = (typeof enumVal) === "string" ? nearestNameInSorted(enumVal, allowedEnum, 3) : null;
  enumSuggestion !== null ? ` (did you mean "${enumSuggestion}"?)` : ` (allowed: ${allowedEnum.join(", ")})`;
})();
          errors.push(`${where}: invalid ${fieldKey} ${JSON.stringify(enumVal)}${enumSuffix}`);
          continue;
        }
      }
      const explicitHint = SPEC_SCHEMA_KEY_HINTS[fieldKey];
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
  if (Array.isArray(rec.theorems)) {
    for (let ti = 0; ti < ((rec.theorems as readonly unknown[])).length; ti += 1) {
      {
        const th = ((rec.theorems as readonly unknown[]))[ti];
        if (((typeof th) === "object") && (th !== null) && !(Array.isArray(th))) {
          {
            const tr = th as Record<string, unknown>;
            const tName = tr.name;
            const tKind = tr.kind;
            if (((typeof tName) !== "string") || (((tName as string)).length === 0)) {
              errors.push(`theorems[${ti}]: theorem requires a non-empty string "name"`);
            }
            if (((tKind === undefined) || (tKind === "prove")) && (!(Array.isArray(tr.goal)) || (((tr.goal as readonly unknown[])).length === 0))) {
              errors.push(`theorems[${ti}]: prove theorem requires a non-empty array "goal" (e.g. ["not", ["exists", [...], ...]])`);
            }
          }
        }
      }
    }
  }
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

const withBindings = (shadowed: ReadonlySet<string>, names: readonly string[]): ReadonlySet<string> => {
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
    {
      if ((typeof (imp.defaultName) === "string") && (imp.defaultName.length > 0)) {
        names.add(imp.defaultName);
      }
      for (const rawName of imp.names ?? []) {
        {
          const parts = rawName.split(IMPORT_ALIAS_SPLIT_REGEX);
          const localName = ((parts[1] ?? (parts[0] ?? ""))).trim();
          if (localName.length > 0) {
            names.add(localName);
          }
        }
      }
    }
  }
  return names;
};

const checkCallArity = (callee: string, args: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  if (shadowed.has(callee)) {
    return;
  }
  const range = ctx.arities.get(callee);
  if (range === undefined) {
    return;
  }
  const min = range[0];
  const max = range[1];
  const hasSpread = args.some(((arg) => Array.isArray(arg) && ((arg[0] === "spread") || (arg[0] === "..."))));
  const fixedCount = hasSpread ? (args.filter(((arg) => !((Array.isArray(arg) && ((arg[0] === "spread") || (arg[0] === "..."))))))).length : args.length;
  const bad = hasSpread ? (fixedCount > max) : ((args.length < min) || (args.length > max));
  if (bad) {
    ctx.errors.push(`${ctx.where}: call to "${callee}" passes ${args.length} argument(s), but "${callee}" accepts ${formatArityRange(range)}`);
  }
};

const findDirectControlFlow = (expr: unknown): string | undefined => {
  if (!(Array.isArray(expr)) || (expr.length === 0)) {
    return undefined;
  }
  const head = expr[0];
  if ((typeof head) === "string") {
    {
      if (CONTROL_FLOW_HEADS.has(head)) {
        return head;
      }
      if (SKIP_SPEC_HEADS.has(head) || FUNCTION_BOUNDARY_HEADS.has(head)) {
        return undefined;
      }
    }
  }
  for (let i = 1; i < expr.length; i += 1) {
    {
      const nested = findDirectControlFlow(expr[i]);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
};

const walkBeginForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext, inStmtPos: boolean): void => {
  if (!(inStmtPos)) {
    {
      const flow = findDirectControlFlow(expr);
      if (flow !== undefined) {
        ctx.errors.push(`${ctx.where}: expression-position ["begin", ...] compiles as an IIFE and captures/breaks "${flow}" (move into statement position or return a final expression instead)`);
      }
    }
  }
  walkSequential(expr.slice(1), shadowed, ctx);
};

const walkSequential = (items: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  let current = shadowed;
  for (const item of items) {
    {
      walkSpecExpr(item, current, ctx, true);
      current = withBindings(current, bindingsFromDecl(item));
    }
  }
};

const walkObjectSpread = (entries: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  for (const entry of entries) {
    {
      if ((entry !== null) && ((typeof entry) === "object") && !(Array.isArray(entry))) {
        {
          for (const val of Object.values(entry)) {
            walkSpecExpr(val, shadowed, ctx, false);
          }
          continue;
        }
      }
      if (!(Array.isArray(entry)) || (entry.length < 2)) {
        {
          walkSpecExpr(entry, shadowed, ctx, false);
          continue;
        }
      }
      const tag = entry[0];
      if (tag === "...") {
        walkSpecExpr(entry[1], shadowed, ctx, false);
      } else if (tag === "computed") {
        {
          walkSpecExpr(entry[1], shadowed, ctx, false);
          walkSpecExpr(entry[2], shadowed, ctx, false);
        }
      } else if ((tag === "when") || (tag === "unless")) {
        {
          walkSpecExpr(entry[1], shadowed, ctx, false);
          walkSpecExpr(entry[3], shadowed, ctx, false);
        }
      } else if ((tag === "kv") || (tag === "prop") || (tag === "getter")) {
        walkSpecExpr(entry[2], shadowed, ctx, (tag === "getter"));
      } else {
        walkSpecExpr(entry, shadowed, ctx, false);
      }
    }
  }
};

const walkBranches = (branches: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext, branchInStmtPos: boolean): void => {
  for (const branch of branches) {
    {
      if (Array.isArray(branch) && (branch.length >= 2)) {
        {
          if (branch[0] !== "else") {
            walkSpecExpr(branch[0], shadowed, ctx, false);
          }
          walkSpecExpr(branch[1], shadowed, ctx, branchInStmtPos);
        }
      }
    }
  }
};

const walkSlice = (items: readonly unknown[], start: number, shadowed: ReadonlySet<string>, ctx: WalkContext, inStmtPos: boolean): void => {
  for (let i = start; i < items.length; i += 1) {
    {
      walkSpecExpr(items[i], shadowed, ctx, inStmtPos);
    }
  }
};

const walkLambdaForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  const rawParams = Array.isArray(expr[1]) ? (expr[1] as readonly unknown[]) : [];
  const paramNames = rawParams.flatMap(extractBoundNames);
  const fnCtx = ctx.inConst ? { "arities": ctx.arities, "declaredNames": ctx.declaredNames, "errors": ctx.errors, "inConst": false, "where": ctx.where } : ctx;
  walkSpecExpr(expr[2], withBindings(shadowed, paramNames), fnCtx, true);
};

const walkAsForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  const inner = expr[1];
  if (Array.isArray(inner) && (inner[0] === "new")) {
    {
      walkSlice(inner, 2, shadowed, ctx, false);
      return;
    }
  }
  walkSpecExpr(inner, shadowed, ctx, false);
};

const walkNewForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  const emptyErr = checkUntypedEmptyCollection(ctx.where, expr);
  if (emptyErr !== undefined) {
    ctx.errors.push(emptyErr);
  }
  walkSlice(expr, 2, shadowed, ctx, false);
};

const walkEffectGenSelfForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  walkSpecExpr(expr[1], shadowed, ctx, false);
  walkSequential(expr.slice(2), shadowed, ctx);
};

const walkForForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  if ((expr.length < 5) || ((typeof expr[1]) === "string")) {
    {
      ctx.errors.push(`${ctx.where}: bare "for" requires C-style init/cond/step clauses (e.g. ["for", ["let", "i", 0], ...]), not a variable name — use ["for-range", "i", start, end, ...body] for range loops`);
      return;
    }
  }
  walkSpecExpr(expr[1], shadowed, ctx, true);
  const loopShadowed = withBindings(shadowed, bindingsFromDecl(expr[1]));
  walkSpecExpr(expr[2], loopShadowed, ctx, false);
  walkSpecExpr(expr[3], loopShadowed, ctx, true);
  walkSequential(expr.slice(4), loopShadowed, ctx);
};

const walkForOfForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  walkSpecExpr(expr[2], shadowed, ctx, false);
  const loopShadowed = withBindings(shadowed, extractBoundNames(expr[1]));
  walkSequential(expr.slice(3), loopShadowed, ctx);
};

const walkForRangeForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  walkSpecExpr(expr[2], shadowed, ctx, false);
  walkSpecExpr(expr[3], shadowed, ctx, false);
  const loopShadowed = withBindings(shadowed, extractBoundNames(expr[1]));
  walkSequential(expr.slice(4), loopShadowed, ctx);
};

const walkIfForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext, inStmtPos: boolean): void => {
  if (!(inStmtPos) && (expr.length < 4)) {
    {
      ctx.errors.push(formatStatementInExprError(ctx.where, "if"));
      return;
    }
  }
  walkSpecExpr(expr[1], shadowed, ctx, false);
  walkSpecExpr(expr[2], shadowed, ctx, inStmtPos);
  if (expr.length >= 4) {
    walkSpecExpr(expr[3], shadowed, ctx, inStmtPos);
  }
};

const walkWhileForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  walkSpecExpr(expr[1], shadowed, ctx, false);
  walkSequential(expr.slice(2), shadowed, ctx);
};

const walkSwitchForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  walkSpecExpr(expr[1], shadowed, ctx, false);
  for (const branch of expr.slice(2)) {
    {
      if (!(Array.isArray(branch)) || (branch.length < 2) || ((branch[0] !== "case") && (branch[0] !== "default"))) {
        ctx.errors.push(`${ctx.where}: switch clause must start with "case" or "default" (use ["case", ["label"], ...stmts] or ["default", ...stmts])`);
      } else {
        {
          if ((branch[0] === "case") && ((branch.length < 3) || !(Array.isArray(branch[1])))) {
            ctx.errors.push(`${ctx.where}: switch "case" requires a label array and body statements (use ["case", ["label"], ...stmts])`);
          }
          const start = branch[0] === "case" ? 2 : 1;
          walkSequential(branch.slice(start), shadowed, ctx);
        }
      }
    }
  }
};

const walkTryForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  walkSpecExpr(expr[1], shadowed, ctx, true);
  const catchShadowed = withBindings(shadowed, extractBoundNames(expr[2]));
  walkSpecExpr(expr[3], catchShadowed, ctx, true);
  if (expr.length >= 5) {
    walkSpecExpr(expr[4], shadowed, ctx, true);
  }
};

const walkCallForm = (head: string, expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  const genericMatch = GENERIC_CALL_HEAD_REGEX.exec(head);
  const unshadowed = !((shadowed.has(head) || ctx.declaredNames.has(head)));
  if ((head === "-") && (expr.length === 2)) {
    ctx.errors.push(`${ctx.where}: bare unary "-" is rejected in Lion specs (use ["number/subtract", 0, x] or a negative number literal)`);
  } else if (Object.hasOwn(INVALID_OPERATOR_HINTS, head)) {
    ctx.errors.push(`${ctx.where}: invalid Lion spec operator "${head}" (${INVALID_OPERATOR_HINTS[head]})`);
  } else if (((head === ".") || (head === "?.")) && (expr.length !== 3)) {
    ctx.errors.push(`${ctx.where}: "${head}" takes exactly 2 arguments (object, property), got ${expr.length - 1}`);
  } else if (genericMatch !== null) {
    {
      const fnName = genericMatch[1];
      const typeArgs = genericMatch[2];
      ctx.errors.push(`${ctx.where}: generic call head "${head}" is rejected by the self-hosted compiler (use ["ts/call-t", "${fnName}", "${typeArgs}", ...])`);
    }
  } else if (Object.hasOwn(JS_RESERVED_KEYWORD_HINTS, head) && unshadowed) {
    ctx.errors.push(`${ctx.where}: JS reserved keyword "${head}" cannot be called as a Lion spec head (${JS_RESERVED_KEYWORD_HINTS[head]})`);
  } else if (Object.hasOwn(BARE_GLOBAL_HINTS, head) && unshadowed) {
    ctx.errors.push(`${ctx.where}: bare JS global "${head}" cannot be called directly in a Lion spec (${BARE_GLOBAL_HINTS[head]})`);
  } else if (head.startsWith("global/") && unshadowed) {
    {
      const globalName = head.slice(7);
      const globalHint = BARE_GLOBAL_HINTS[globalName] ?? `use ["ts/call", ["global", "${globalName}"], ...] or [".call", ["global", "${globalName}"], ...]`;
      ctx.errors.push(`${ctx.where}: invalid Lion spec operator "${head}" (${globalHint})`);
    }
  } else if (head.includes("/") && !(SUPPORTED_SPEC_OPERATOR_SET.has(head)) && unshadowed) {
    {
      const suggestion = nearestNameInSorted(head, SUPPORTED_SPEC_OPERATORS, 4);
      ctx.errors.push(formatUnknownSpecOperatorError(ctx.where, head, suggestion));
    }
  } else if (head.includes("-") && !(head.includes("/")) && (/^[A-Za-z_$][A-Za-z0-9_$-]*$/).test(head) && !(HYPHENATED_SPEC_HEAD_SET.has(head)) && unshadowed) {
    {
      const hyphenSuggestion = nearestNameInSorted(head, HYPHENATED_SPEC_HEADS, 4);
      const hyphenSuffix = hyphenSuggestion !== null ? ` (did you mean "${hyphenSuggestion}"? JS identifiers cannot contain "-")` : " (JS identifiers cannot contain \"-\"; run `bun run extract --forms` to list valid Lion spec forms)";
      ctx.errors.push(`${ctx.where}: unknown hyphenated Lion spec form "${head}"${hyphenSuffix}`);
    }
  } else if (ctx.inConst && unshadowed && !(CONSTANT_BUILTIN_HEADS.has(head))) {
    ctx.errors.push(`${ctx.where}: raw array literal starting with "${head}" inside a constant compiles as a function call (wrap static data in ["quote", ...] or use ["array/make", ...])`);
  } else if (unshadowed && !(head.includes("/")) && !(VALID_SYMBOLIC_SPEC_HEADS.has(head)) && !(IDENT_HEAD_REGEX.test(head))) {
    ctx.errors.push(`${ctx.where}: invalid symbolic Lion spec call head "${head}" (use canonical Lion spec operators such as ["number/add", ...], ["spread", ...], ["template", ...], or [".call", ...])`);
  }
  if (((head === "map/new") || (head === "weakmap/new")) && (expr.length > 2)) {
    ctx.errors.push(`${ctx.where}: "${head}" takes at most 1 comma-separated type-args string (use ["${head}", "K, V"]), got ${expr.length - 1}`);
  }
  if (((head === "ts/call") || (head === "ts/call-t")) && ((typeof expr[1]) === "string") && Object.hasOwn(BARE_GLOBAL_HINTS, (expr[1] as string)) && !(shadowed.has((expr[1] as string))) && !(ctx.declaredNames.has((expr[1] as string)))) {
    ctx.errors.push(`${ctx.where}: bare global "${expr[1] as string}" in "${head}" emits a string literal — wrap it as ["global", "${expr[1] as string}"]`);
  }
  if ((head === "ts/call") && ((typeof expr[1]) === "string")) {
    checkCallArity((expr[1] as string), expr.slice(2), shadowed, ctx);
  } else if ((head === "ts/call-t") && ((typeof expr[1]) === "string")) {
    checkCallArity((expr[1] as string), expr.slice(3), shadowed, ctx);
  } else {
    checkCallArity(head, expr.slice(1), shadowed, ctx);
  }
};

const walkSpecExpr = (expr: unknown, shadowed: ReadonlySet<string>, ctx: WalkContext, inStmtPos: boolean): void => {
  if (!(Array.isArray(expr))) {
    {
      if ((typeof expr) === "string") {
        {
          const dotMatch = DOTTED_IDENT_REGEX.exec(expr);
          if ((dotMatch !== null) && shadowed.has((dotMatch[1] ?? ""))) {
            ctx.errors.push(`${ctx.where}: bare dotted string "${expr}" looks like property access on local "${dotMatch[1]}" (use [".", "${dotMatch[1]}", "${dotMatch[2]}"] or ["quote", "${expr}"] for a literal string)`);
          }
        }
      }
      if ((expr !== null) && ((typeof expr) === "object")) {
        {
          if (Object.hasOwn(expr, "spread") && Array.isArray(((expr as Record<string, unknown>)).spread)) {
            ctx.errors.push(`${ctx.where}: object literal key "spread" with an expression array compiles as a literal property { spread: ... }, not object spread — use ["object/spread", ["...", expr], ...]`);
          }
          for (const value of Object.values(expr)) {
            {
              walkSpecExpr(value, shadowed, ctx, false);
            }
          }
        }
      }
      return;
    }
  }
  if (expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (((typeof head) === "number") || ((typeof head) === "boolean") || (head === null)) {
    {
      ctx.errors.push(`${ctx.where}: raw array literal starting with ${JSON.stringify(head)} compiles as a function call in a Lion spec (use ["array/make", ...] or ["quote", ...])`);
      return;
    }
  }
  if ((typeof head) === "string") {
    {
      if (SKIP_SPEC_HEADS.has(head)) {
        return;
      }
      if (!(inStmtPos) && STATEMENT_ONLY_FORMS.has(head)) {
        {
          ctx.errors.push(formatStatementInExprError(ctx.where, head));
          return;
        }
      }
      const special = SPECIAL_WALKERS[head];
      if (special !== undefined) {
        {
          special(expr, shadowed, ctx, inStmtPos);
          return;
        }
      }
      walkCallForm(head, expr, shadowed, ctx);
    }
  }
  walkSlice(expr, 1, shadowed, ctx, false);
};

const checkBareNullishLiteral = (val: unknown, ctx: WalkContext): void => {
  if ((val === "undefined") || (val === "null")) {
    ctx.errors.push(`${ctx.where}: bare string "${val as string}" compiles as a string literal rather than JS ${val as string} (use ["${val as string}"] for the value or ["quote", "${val as string}"] for the string)`);
  }
};

const walkDotForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  const head = expr[0] as string;
  if (((head === ".") || (head === "?.")) && (expr.length !== 3)) {
    ctx.errors.push(`${ctx.where}: "${head}" takes exactly 2 arguments (object, property), got ${expr.length - 1}`);
  }
  if (!(((head === ".") || (head === "?."))) && ((expr[2] === "replace") || (expr[2] === "replaceAll")) && (expr.length < 5)) {
    ctx.errors.push(`${ctx.where}: "${expr[2] as string}" requires 2 arguments (pattern, replacement); missing replacement emits undefined`);
  }
  if ((expr.length > 1) && ((typeof expr[1]) === "string") && Object.hasOwn(BARE_GLOBAL_HINTS, (expr[1] as string)) && !(shadowed.has((expr[1] as string))) && !(ctx.declaredNames.has((expr[1] as string)))) {
    ctx.errors.push(`${ctx.where}: bare global "${expr[1] as string}" in "${head}" emits a string literal — wrap it as ["global", "${expr[1] as string}"]`);
  }
  if (expr.length > 1) {
    walkSpecExpr(expr[1], shadowed, ctx, false);
  }
  walkSlice(expr, 3, shadowed, ctx, false);
};

const walkBindingValueForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  if (expr.length > 2) {
    checkBareNullishLiteral(expr[2], ctx);
  }
  walkSlice(expr, 2, shadowed, ctx, false);
};

const walkSetPropForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  if (expr.length > 1) {
    walkSpecExpr(expr[1], shadowed, ctx, false);
  }
  if (expr.length > 3) {
    {
      checkBareNullishLiteral(expr[3], ctx);
      walkSpecExpr(expr[3], shadowed, ctx, false);
    }
  }
};

const walkNullishCoalesceForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  if (expr.length > 2) {
    checkBareNullishLiteral(expr[2], ctx);
  }
  walkSlice(expr, 1, shadowed, ctx, false);
};

const walkReturnForm = (expr: readonly unknown[], shadowed: ReadonlySet<string>, ctx: WalkContext): void => {
  if ((expr.length > 1) && (ctx.returns !== undefined) && !(ctx.returns.includes("string"))) {
    checkBareNullishLiteral(expr[1], ctx);
  }
  walkSlice(expr, 1, shadowed, ctx, false);
};

const walkConstReassignments = (expr: unknown, constSet: ReadonlySet<string>, where: string, errors: string[]): void => {
  if (!(Array.isArray(expr))) {
    {
      if ((expr !== null) && ((typeof expr) === "object")) {
        for (const v of Object.values(expr)) {
          walkConstReassignments(v, constSet, where, errors);
        }
      }
      return;
    }
  }
  if (expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (((typeof head) === "string") && SKIP_SPEC_HEADS.has(head)) {
    return;
  }
  if ((head === "begin") || (head === "block") || (head === "effect/gen")) {
    {
      const scoped = new Set<string>(constSet);
      for (let i = 1; i < expr.length; i += 1) {
        {
          const st = expr[i];
          walkConstReassignments(st, scoped, where, errors);
          if (Array.isArray(st)) {
            {
              const sh = st[0];
              if ((sh === "define") || (sh === "define-destr")) {
                for (const bn of bindingsFromDecl(st)) {
                  scoped.add(bn);
                }
              } else if ((sh === "let") || (sh === "let-decl") || (sh === "let-destr")) {
                for (const bn of sh === "let-decl" ? extractBoundNames(st[1]) : bindingsFromDecl(st)) {
                  scoped.delete(bn);
                }
              }
            }
          }
        }
      }
      return;
    }
  }
  if ((head === "set!") && ((typeof expr[1]) === "string")) {
    {
      const target = expr[1] as string;
      if (constSet.has(target)) {
        errors.push(`${where}: cannot reassign immutable const "${target}" via ["set!", "${target}", ...] (declare with ["let", "${target}", ...] instead of ["define", "${target}", ...])`);
      }
      if (expr.length > 2) {
        walkConstReassignments(expr[2], constSet, where, errors);
      }
      return;
    }
  }
  if ((head === "lambda") || (head === "ts/async-lambda") || (head === "ts/fn") || (head === "ts/gen")) {
    {
      const scoped = new Set<string>(constSet);
      const ps = Array.isArray(expr[1]) ? ((expr[1] as readonly unknown[])).flatMap(extractBoundNames) : [];
      for (const p of ps) {
        scoped.delete(p);
      }
      walkConstReassignments(expr[2], scoped, where, errors);
      return;
    }
  }
  if (((head === "for-of") || (head === "for-await")) || (head === "for-range")) {
    {
      const startIdx = (head === "for-of") || (head === "for-await") ? 3 : 4;
      walkConstReassignments(expr[2], constSet, where, errors);
      if (head === "for-range") {
        walkConstReassignments(expr[3], constSet, where, errors);
      }
      const scoped = new Set<string>(constSet);
      for (const bn of extractBoundNames(expr[1])) {
        scoped.delete(bn);
      }
      for (let i = startIdx; i < expr.length; i += 1) {
        walkConstReassignments(expr[i], scoped, where, errors);
      }
      return;
    }
  }
  if (head === "try") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      const scoped = new Set<string>(constSet);
      for (const bn of extractBoundNames(expr[2])) {
        scoped.delete(bn);
      }
      walkConstReassignments(expr[3], scoped, where, errors);
      return;
    }
  }
  for (let i = 1; i < expr.length; i += 1) {
    walkConstReassignments(expr[i], constSet, where, errors);
  }
};

/** Statically analyzes a Lion spec AST expression/block and reports any ["set!", name, ...] mutation targeting an immutable ["define", name, ...] binding before TypeScript emission. */
export const findConstReassignments = (expr: unknown, where: string, initialConstNames: ReadonlySet<string> = new Set<string>()): readonly string[] => {
  const errors = [] as string[];
  walkConstReassignments(expr, initialConstNames, where, errors);
  return errors;
};

/** Reports any unquoted bare "undefined" or "null" string appearing in expression position outside ["quote", ...], catching accidental string emission where ["undefined"] or ["null"] was intended. */
export const findBareUndefinedOrNullStrings = (expr: unknown, where: string): readonly string[] => {
  const errors = [] as string[];
  const visit = (node: unknown) => {
  if ((node === "undefined") || (node === "null")) {
    {
      errors.push(`${where}: bare string "${node as string}" compiles as a string literal (use ["${node as string}"] or ["quote", "${node as string}"])`);
      return;
    }
  }
  if (!(Array.isArray(node))) {
    {
      if ((node !== null) && ((typeof node) === "object")) {
        for (const v of Object.values(node)) {
          visit(v);
        }
      }
      return;
    }
  }
  if (node.length === 0) {
    return;
  }
  const h = node[0];
  if (((typeof h) === "string") && SKIP_SPEC_HEADS.has(h)) {
    return;
  }
  if ((h === ".") || (h === "?.") || (h === ".call") || (h === "ts/opt-mcall")) {
    {
      visit(node[1]);
      for (let i = 3; i < node.length; i += 1) {
        visit(node[i]);
      }
      return;
    }
  }
  if (h === "set-prop!") {
    {
      visit(node[1]);
      visit(node[3]);
      return;
    }
  }
  if ((h === "as") || (h === "ts/satisfies")) {
    {
      visit(node[1]);
      return;
    }
  }
  if (h === "new") {
    {
      for (let i = 2; i < node.length; i += 1) {
        visit(node[i]);
      }
      return;
    }
  }
  if ((h === "define") || (h === "let") || (h === "set!") || (h === "lambda") || (h === "ts/async-lambda") || (h === "ts/fn") || (h === "ts/gen")) {
    {
      visit(node[2]);
      return;
    }
  }
  for (let i = 1; i < node.length; i += 1) {
    visit(node[i]);
  }
};
  visit(expr);
  return errors;
};

/** Synthesizes a canonical Draft 2020-12 JSON Schema for specs/**\/*.lion.json directly from SPEC_SCHEMA_ALLOWED_KEYS, SPEC_SCHEMA_ALLOWED_ENUMS, SUPPORTED_SPEC_OPERATORS, and STATEMENT_ONLY_FORMS. */
export const buildSpecJsonSchema = (): Readonly<Record<string, unknown>> => {
  const defs = {  } as Record<string, unknown>;
  for (const entry of Object.entries(SPEC_SCHEMA_ALLOWED_KEYS)) {
    const section = entry[0];
    const keys = entry[1];
    const props = {  } as Record<string, unknown>;
    for (const k of keys) {
      const enumVals = SPEC_SCHEMA_ALLOWED_ENUMS[`${section}.${k}`];
      props[k] = enumVals !== undefined ? { "enum": enumVals, "type": "string" } : {  };
    }
    defs[section] = { "additionalProperties": false, "properties": props, "type": "object" };
  }
  return { "$defs": defs, "$id": "https://lionlang.dev/schemas/lion-module-spec.schema.json", "$ref": "#/$defs/module", "$schema": "https://json-schema.org/draft/2020-12/schema", "description": "Single-source JSON Schema generated directly from specs/metrics/spec-grammar-rules.lion.json and extract-ts-core.ts.", "required": ["module", "target", "description"], "title": "LionModuleSpec", "x-statement-only-forms": (Array.from(STATEMENT_ONLY_FORMS)).sort(), "x-supported-operators": SUPPORTED_SPEC_OPERATORS };
};

/** Validates a LionModuleSpec's schema keys and all function/constant/class AST expressions against canonical grammar, operator, empty-generic, const-reassignment, dotted-local, bare-nullish, and call-arity rules before compiling TypeScript. */
export const validateSpecAst = (spec: LionModuleSpec, arities: ReadonlyMap<string, ArityRange>): readonly string[] => {
  const errors = [...(validateSpecSchema(spec))] as string[];
  const declaredNames = collectDeclaredNames(spec);
  const immutableModuleConsts = new Set<string>();
  for (const c of spec.constants ?? []) {
    if (c.mutable !== true) {
      immutableModuleConsts.add(c.name);
    }
  }
  for (const fn of spec.functions ?? []) {
    const where = `function ${fn.name}`;
    const paramNames = fn.params.flatMap(extractBoundNames);
    const ctx = { arities, declaredNames, errors, "inConst": false, "returns": fn.returns, where };
    for (const p of fn.params) {
      if (Array.isArray(p) && (p.length >= 3) && (p[1] !== "string")) {
        checkBareNullishLiteral(p[2], ctx);
      }
    }
    walkSpecExpr(fn.body, new Set<string>(paramNames), ctx, true);
    const fnConsts = new Set<string>(immutableModuleConsts);
    for (const pn of paramNames) {
      fnConsts.delete(pn);
    }
    for (const ce of findConstReassignments(fn.body, where, fnConsts)) {
      errors.push(ce);
    }
  }
  for (const c of spec.constants ?? []) {
    walkSpecExpr(c.value, new Set<string>(), { arities, declaredNames, errors, "inConst": true, "where": `constant ${c.name}` }, false);
  }
  for (const cls of spec.classes ?? []) {
    for (const field of cls.fields ?? []) {
      if (field.init !== undefined) {
        walkSpecExpr(field.init, new Set<string>(), { arities, declaredNames, errors, "inConst": false, "where": `field ${cls.name}.${field.name}` }, false);
      }
    }
    for (const m of cls.methods ?? []) {
      const where = `method ${cls.name}.${m.name}`;
      const paramNames = m.params.flatMap(extractBoundNames);
      const mCtx = { arities, declaredNames, errors, "inConst": false, "returns": m.returns, where };
      walkSpecExpr(m.body, new Set<string>(paramNames), mCtx, true);
      const mConsts = new Set<string>(immutableModuleConsts);
      for (const pn of paramNames) {
        mConsts.delete(pn);
      }
      for (const ce of findConstReassignments(m.body, where, mConsts)) {
        errors.push(ce);
      }
    }
  }
  return errors;
};

const SPECIAL_WALKERS: Readonly<Record<string, SpecialWalker>> = { ".": walkDotForm, ".call": walkDotForm, "?.": walkDotForm, "??": walkNullishCoalesceForm, "as": walkAsForm, "begin": walkBeginForm, "block": ((expr, shadowed, ctx) => walkSequential(expr.slice(1), shadowed, ctx)), "cond": ((expr, shadowed, ctx, inStmtPos) => walkBranches(expr.slice(1), shadowed, ctx, inStmtPos)), "define": walkBindingValueForm, "define-destr": ((expr, shadowed, ctx) => walkSlice(expr, 3, shadowed, ctx, false)), "effect/gen": ((expr, shadowed, ctx) => walkSequential(expr.slice(1), shadowed, (ctx.inConst ? { "arities": ctx.arities, "declaredNames": ctx.declaredNames, "errors": ctx.errors, "inConst": false, "where": ctx.where } : ctx))), "effect/gen-self": walkEffectGenSelfForm, "for": walkForForm, "for-of": walkForOfForm, "for-range": walkForRangeForm, "if": walkIfForm, "lambda": walkLambdaForm, "let": walkBindingValueForm, "let-destr": ((expr, shadowed, ctx) => walkSlice(expr, 3, shadowed, ctx, false)), "new": walkNewForm, "object/spread": ((expr, shadowed, ctx) => walkObjectSpread(expr.slice(1), shadowed, ctx)), "return": walkReturnForm, "set!": walkBindingValueForm, "set-prop!": walkSetPropForm, "switch": walkSwitchForm, "try": walkTryForm, "try-finally": ((expr, shadowed, ctx) => {
  walkSpecExpr(expr[1], shadowed, ctx, true);
  return walkSpecExpr(expr[2], shadowed, ctx, true);
}), "ts/async-lambda": walkLambdaForm, "ts/fn": walkLambdaForm, "ts/gen": walkLambdaForm, "ts/opt-mcall": walkDotForm, "ts/satisfies": walkAsForm, "while": walkWhileForm, "for-await": walkForOfForm };

export const SPECIAL_WALKER_HEADS: ReadonlySet<string> = new Set(Object.keys(SPECIAL_WALKERS));
