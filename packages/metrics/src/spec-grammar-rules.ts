// Generated from specs/metrics/spec-grammar-rules.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical Lion spec authoring guard tables and actionable diagnostic formatters for extract-ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export const INVALID_OPERATOR_HINTS: Readonly<Record<string, string>> = { "!": "use [\"not\", x]", "!=": "use [\"not\", [\"=\", a, b]]", "!==": "use [\"not\", [\"=\", a, b]]", "&&": "use [\"and\", ...]", "==": "use [\"=\", a, b]", "===": "use [\"=\", a, b]", "array/spread": "use [\"array/make\", [\"spread\", ...]]", "||": "use [\"or\", ...]" };

export const BARE_GLOBAL_HINTS: Readonly<Record<string, string>> = { "Array": "use [\"ts/call\", [\"global\", \"Array\"], ...]", "BigInt": "use [\"ts/call\", [\"global\", \"BigInt\"], ...]", "Boolean": "use [\"ts/call\", [\"global\", \"Boolean\"], ...]", "Date": "use [\"new\", \"Date\", ...] or [\"ts/call\", [\"global\", \"Date\"], ...]", "Error": "use [\"new\", \"Error\", ...] or [\"ts/call\", [\"global\", \"Error\"], ...]", "JSON": "use [\".call\", [\"global\", \"JSON\"], ...]", "Map": "use [\"new\", \"Map\", ...]", "Math": "use [\".call\", [\"global\", \"Math\"], ...]", "Number": "use [\"ts/call\", [\"global\", \"Number\"], ...]", "Object": "use [\"ts/call\", [\"global\", \"Object\"], ...]", "Promise": "use [\"new\", \"Promise\", ...] or [\".call\", [\"global\", \"Promise\"], ...]", "RangeError": "use [\"new\", \"RangeError\", ...]", "RegExp": "use [\"new\", \"RegExp\", ...] or [\"regex\", pattern, flags]", "Set": "use [\"new\", \"Set\", ...]", "String": "use [\"ts/call\", [\"global\", \"String\"], ...]", "Symbol": "use [\"ts/call\", [\"global\", \"Symbol\"], ...]", "TextDecoder": "use [\"new\", \"TextDecoder\", ...]", "TextEncoder": "use [\"new\", \"TextEncoder\", ...]", "TypeError": "use [\"new\", \"TypeError\", ...]", "Uint8Array": "use [\"new\", \"Uint8Array\", ...]", "WeakMap": "use [\"new\", \"WeakMap\", ...]", "WeakSet": "use [\"new\", \"WeakSet\", ...]" };

export const JS_RESERVED_KEYWORD_HINTS: Readonly<Record<string, string>> = { "case": "use [\"switch\", expr, [caseVal, body], [\"default\", fallback]]", "catch": "use [\"try\", body, \"err\", handler]", "class": "declare classes via the spec's top-level \"classes\" array", "const": "use [\"define\", name, value]", "debugger": "not supported in Lion specs", "default": "use [\"default\", body] inside a [\"switch\", ...] branch", "delete": "use [\"object/remove\", obj, key] or [\"map/delete!\", m, k]", "do": "use [\"while\", cond, body]", "else": "use [\"else\", value] inside [\"cond\", ...] or 4-arg [\"if\", test, then, else]", "enum": "declare union types via the spec's top-level \"types\" map", "export": "set \"export\": true on the spec function/constant entry", "extends": "declare inheritance in the spec's top-level \"classes\" or \"interfaces\" metadata", "finally": "use [\"try\", body, \"err\", handler]", "function": "use [\"lambda\", [params...], body] or [\"ts/fn\", [params...], body]", "implements": "declare interface conformance in the spec's top-level \"classes\" metadata", "import": "declare imports in the spec's top-level \"imports\" array", "interface": "declare interfaces in the spec's top-level \"interfaces\" map", "package": "not a valid Lion spec operator", "private": "set \"export\": false on the spec function/constant entry", "protected": "not a valid Lion spec operator", "public": "set \"export\": true on the spec function/constant entry", "static": "declare static members via the spec's top-level \"classes\" metadata", "var": "use [\"let\", name, value] for mutable bindings or [\"define\", name, value] for const", "void": "use [\"undefined\"] instead of void", "with": "not supported in strict TypeScript" };

export const EXTRA_SLASH_OPERATORS: readonly string[] = ["array/pop!", "array/push!", "array/set!", "array/sort-by", "bigint/from", "effect/fail", "effect/flatMap", "effect/forEach", "effect/gen", "effect/gen-self", "effect/map", "effect/succeed", "effect/suspend", "effect/sync", "effect/try", "effect/void", "map/clear!", "map/delete!", "map/entries", "map/from", "map/get", "map/has?", "map/keys", "map/new", "map/set!", "map/size", "map/values", "number/fromBigint", "number/isFinite", "number/isSafeInteger", "object/spread", "set/add!", "set/delete!", "set/from", "set/has?", "set/new", "set/size", "set/values", "ts/async-lambda", "ts/await", "ts/bigint", "ts/call", "ts/call-t", "ts/fn", "ts/gen", "ts/inst", "ts/opt-call", "ts/opt-index", "ts/opt-mcall", "ts/satisfies", "weakmap/new"];

const IDENT_TOKEN_REGEX = /[A-Za-z_$][A-Za-z0-9_$]*/g;

const LEADING_DOTS_REGEX = /^\.\.\./;

const TRAILING_OPT_REGEX = /\?$/;

export const STATEMENT_IN_EXPR_HINTS: Readonly<Record<string, string>> = { "block": "use [\"begin\", ...] when an expression value is needed, or place [\"block\", ...] in statement position", "define": "place [\"define\", name, value] directly as a statement inside [\"begin\", ...] or [\"block\", ...]", "if": "use [\"cond\", [test, thenExpr], [\"else\", elseExpr]] in expression position", "let": "place [\"let\", name, value] directly as a statement inside [\"begin\", ...] or [\"block\", ...]" };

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
