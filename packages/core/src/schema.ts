/**
 * Structural schema subtyping (`schemaIncludes`) and canonical JSON rendering
 * (`schemaToJson`) over the unified kernel `Schema` algebra (`value.ts`).
 *
 * Soundness invariant: if `schemaIncludes(sub, sup)` is `true`, then for every
 * canonical value `v`, `fits(v, sub) => fits(v, sup)`.
 */
import { SPECIAL_FORM_NAMES } from "./analyze.ts";
import { type JsonExpr, PRIM_NAMES } from "./eval-context.ts";
import { encodeWire } from "./format.ts";
import { ratCmp, ratLe, ratToString } from "./rational.ts";
import { fits, type Schema, valEq } from "./value.ts";

const isNeverSchema = (s: Schema): boolean => {
  switch (s.tag) {
    case "enum":
      return s.values.length === 0;
    case "range":
      return ratCmp(s.lo, s.hi) > 0;
    case "not":
      return s.inner.tag === "any";
    case "and":
      return isNeverSchema(s.left) || isNeverSchema(s.right);
    case "or":
      return isNeverSchema(s.left) && isNeverSchema(s.right);
    default:
      return false;
  }
};

const isDisjoint = (a: Schema, b: Schema): boolean => {
  if (isNeverSchema(a) || isNeverSchema(b)) {
    return true;
  }
  if (a.tag === "lit") {
    return !fits(a.value, b);
  }
  if (b.tag === "lit") {
    return !fits(b.value, a);
  }
  if (a.tag === "enum") {
    return a.values.every((v) => !fits(v, b));
  }
  if (b.tag === "enum") {
    return b.values.every((v) => !fits(v, a));
  }
  if (a.tag === "or") {
    return isDisjoint(a.left, b) && isDisjoint(a.right, b);
  }
  if (b.tag === "or") {
    return isDisjoint(a, b.left) && isDisjoint(a, b.right);
  }
  if (a.tag === "and") {
    return isDisjoint(a.left, b) || isDisjoint(a.right, b);
  }
  if (b.tag === "and") {
    return isDisjoint(a, b.left) || isDisjoint(a, b.right);
  }
  if (a.tag === "range" && b.tag === "range") {
    return ratCmp(a.hi, b.lo) < 0 || ratCmp(b.hi, a.lo) < 0;
  }
  const baseTag = (s: Schema): string | undefined => {
    switch (s.tag) {
      case "null":
      case "bool":
      case "str":
      case "arr":
      case "obj":
        return s.tag;
      case "int":
      case "rat":
      case "range":
        return "num";
      case "adt":
        return `adt:${s.ctor}:${s.args.length}`;
      default:
        return undefined;
    }
  };
  const ba = baseTag(a);
  const bb = baseTag(b);
  return ba !== undefined && bb !== undefined && ba !== bb;
};

/**
 * Sound structural subtyping check: returns `true` only when every value
 * matching `sub` is guaranteed to match `sup`.
 */
export const schemaIncludes = (sub: Schema, sup: Schema): boolean => {
  if (sup.tag === "any" || isNeverSchema(sub)) {
    return true;
  }
  if (isNeverSchema(sup)) {
    return false;
  }
  // Structural decompositions on left/right connectives
  if (sub.tag === "or") {
    return schemaIncludes(sub.left, sup) && schemaIncludes(sub.right, sup);
  }
  if (sup.tag === "and") {
    return schemaIncludes(sub, sup.left) && schemaIncludes(sub, sup.right);
  }
  if (sub.tag === "lit") {
    return fits(sub.value, sup);
  }
  if (sub.tag === "enum") {
    return sub.values.every((v) => fits(v, sup));
  }
  if (sub.tag === "and") {
    return schemaIncludes(sub.left, sup) || schemaIncludes(sub.right, sup);
  }
  if (sup.tag === "or") {
    if (schemaIncludes(sub, sup.left) || schemaIncludes(sub, sup.right)) {
      return true;
    }
    if (sub.tag === "bool") {
      return (
        fits({ tag: "bool", value: true }, sup) &&
        fits({ tag: "bool", value: false }, sup)
      );
    }
    return false;
  }
  if (sup.tag === "not") {
    if (sub.tag === "not") {
      return schemaIncludes(sup.inner, sub.inner);
    }
    return isDisjoint(sub, sup.inner);
  }
  if (sub.tag === "not") {
    return false;
  }

  switch (sup.tag) {
    case "null":
      return sub.tag === "null";
    case "bool":
      return sub.tag === "bool";
    case "str":
      return sub.tag === "str";
    case "int":
      return sub.tag === "int";
    case "rat":
      return sub.tag === "rat" || sub.tag === "int" || sub.tag === "range";
    case "range":
      return (
        sub.tag === "range" && ratLe(sup.lo, sub.lo) && ratLe(sub.hi, sup.hi)
      );
    case "lit":
      return false;
    case "enum":
      if (sub.tag === "bool") {
        return (
          sup.values.some((v) => valEq(v, { tag: "bool", value: true })) &&
          sup.values.some((v) => valEq(v, { tag: "bool", value: false }))
        );
      }
      return false;
    case "arr":
      return sub.tag === "arr" && schemaIncludes(sub.elem, sup.elem);
    case "adt":
      return (
        sub.tag === "adt" &&
        sub.ctor === sup.ctor &&
        sub.args.length === sup.args.length &&
        sub.args.every((a, i) => schemaIncludes(a, sup.args[i] as Schema))
      );
    case "obj": {
      if (sub.tag !== "obj") {
        return false;
      }
      const subReq = new Map(sub.fields);
      const subOpt = new Map(sub.optionalFields ?? []);
      // Every required field in sup must be required in sub with a subtype schema.
      for (const [k, supFs] of sup.fields) {
        const subFs = subReq.get(k);
        if (subFs === undefined || !schemaIncludes(subFs, supFs)) {
          return false;
        }
      }
      // Every optional field in sup must (if unconstrained in sub -> only valid if supFs is any;
      // if present as req/opt in sub -> must be subtype of supFs).
      for (const [k, supFs] of sup.optionalFields ?? []) {
        const subFs = subReq.get(k) ?? subOpt.get(k);
        if (subFs === undefined) {
          if (supFs.tag !== "any") {
            return false;
          }
        } else if (!schemaIncludes(subFs, supFs)) {
          return false;
        }
      }
      return true;
    }
    default:
      return false;
  }
};

const WIRE_TAG_KEYS = new Set([
  "$rat",
  "$adt",
  "$unknown",
  "$hole",
  "$bel",
  "$escaped",
]);

const setOwnProp = (
  obj: Record<string, JsonExpr>,
  key: string,
  value: JsonExpr
): void => {
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
};

/** Serializes a kernel `Schema` back into its canonical JSON schema datum. */
export const schemaToJson = (s: Schema): JsonExpr => {
  switch (s.tag) {
    case "any":
    case "null":
    case "bool":
    case "int":
    case "rat":
    case "str":
      return s.tag;
    case "range":
      return [
        "range",
        { $rat: ratToString(s.lo) },
        { $rat: ratToString(s.hi) },
      ];
    case "lit":
      return ["lit", encodeWire(s.value) as JsonExpr];
    case "arr":
      return ["arr", schemaToJson(s.elem)];
    case "obj": {
      const obj: Record<string, JsonExpr> = {};
      let needsEsc = false;
      for (const [k, fs] of s.fields) {
        if (WIRE_TAG_KEYS.has(k)) {
          needsEsc = true;
        }
        setOwnProp(obj, k, schemaToJson(fs));
      }
      for (const [k, fs] of s.optionalFields ?? []) {
        if (WIRE_TAG_KEYS.has(k)) {
          needsEsc = true;
        }
        setOwnProp(obj, k, ["opt", schemaToJson(fs)]);
      }
      return ["obj", needsEsc ? { $escaped: obj } : obj];
    }
    case "adt":
      return ["adt", s.ctor, ...s.args.map(schemaToJson)];
    case "and":
      return ["and", schemaToJson(s.left), schemaToJson(s.right)];
    case "or":
      return ["or", schemaToJson(s.left), schemaToJson(s.right)];
    case "not":
      return ["not", schemaToJson(s.inner)];
    case "enum":
      return ["enum", ...s.values.map((v) => encodeWire(v) as JsonExpr)];
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
};

export type ProgramSchemaMode = "full" | "query" | "mutation";

/** Generates a Draft 2020-12 JSON Schema describing valid canonical Lion programs. */
export const lionProgramJsonSchema = (
  mode: ProgramSchemaMode = "full"
): Record<string, unknown> => {
  const allowedForms: readonly string[] =
    mode === "query"
      ? [
          "quote",
          "rat",
          "adt",
          "let",
          "letrec",
          "fn",
          "if",
          "and",
          "or",
          "match",
          "query",
          "truth",
          "why",
          "assuming",
          "begin",
        ]
      : mode === "mutation"
        ? [
            "begin",
            "rel",
            "fact",
            "retract",
            "rule",
            "quote",
            "rat",
            "adt",
            "let",
            "and",
            "or",
          ]
        : SPECIAL_FORM_NAMES;
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `LionProgram (${mode})`,
    $defs: {
      expr: {
        oneOf: [
          { type: "null" },
          { type: "boolean" },
          { type: "number" },
          { type: "string" },
          {
            type: "array",
            prefixItems: [
              {
                oneOf: [
                  { enum: [...allowedForms, ...PRIM_NAMES] },
                  { $ref: "#/$defs/expr" },
                ],
              },
            ],
            items: { $ref: "#/$defs/expr" },
          },
          {
            type: "object",
            additionalProperties: { $ref: "#/$defs/expr" },
          },
        ],
      },
    },
    $ref: "#/$defs/expr",
  };
};
