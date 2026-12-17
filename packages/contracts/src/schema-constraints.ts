/**
 * Directional schema constraint comparison for JSON Schema numeric bounds
 * (`minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`), string/array
 * length bounds (`minLength`, `maxLength`, `minItems`, `maxItems`), `enum`
 * consistency, and fail-closed uncertainty propagation for unmodeled keywords.
 */

import {
  canonicalSortedJson,
  fits,
  isPlainObject,
  parseSchemaVal,
} from "@lionlang/core";
import {
  convertJsonSchemaToLionSchema,
  plainJsonToVal,
} from "./schema-convert.ts";

interface OrderedBound {
  readonly strict: boolean;
  readonly val: number;
}

export interface ConstraintCompareResult {
  readonly known: boolean;
  readonly newSubOld: boolean;
  readonly oldSubNew: boolean;
}

const UNBOUNDED_LOWER: OrderedBound = {
  val: Number.NEGATIVE_INFINITY,
  strict: false,
};

const METADATA_KEYS = new Set([
  "description",
  "title",
  "examples",
  "default",
  "required",
  "type",
  "$schema",
]);

const NUMERIC_KEYS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
]);

const isTighterOrEqual = (a: OrderedBound, b: OrderedBound): boolean =>
  a.val > b.val || (a.val === b.val && (a.strict || !b.strict));

const maxBound = (a: OrderedBound, b: OrderedBound): OrderedBound =>
  isTighterOrEqual(a, b) ? a : b;

const extractNumericBounds = (
  rec: Record<string, unknown>
):
  | { readonly lower: OrderedBound; readonly upperNeg: OrderedBound }
  | undefined => {
  const isInt = rec.type === "integer";
  let lower: OrderedBound = UNBOUNDED_LOWER;
  let upperNeg: OrderedBound = UNBOUNDED_LOWER;

  if (rec.minimum !== undefined) {
    if (typeof rec.minimum !== "number" || !Number.isFinite(rec.minimum)) {
      return undefined;
    }
    lower = maxBound(lower, {
      val: isInt ? Math.ceil(rec.minimum) : rec.minimum,
      strict: false,
    });
  }
  if (rec.exclusiveMinimum !== undefined) {
    if (
      typeof rec.exclusiveMinimum !== "number" ||
      !Number.isFinite(rec.exclusiveMinimum)
    ) {
      return undefined;
    }
    lower = maxBound(
      lower,
      isInt
        ? { val: Math.floor(rec.exclusiveMinimum) + 1, strict: false }
        : { val: rec.exclusiveMinimum, strict: true }
    );
  }
  if (rec.maximum !== undefined) {
    if (typeof rec.maximum !== "number" || !Number.isFinite(rec.maximum)) {
      return undefined;
    }
    upperNeg = maxBound(upperNeg, {
      val: -(isInt ? Math.floor(rec.maximum) : rec.maximum),
      strict: false,
    });
  }
  if (rec.exclusiveMaximum !== undefined) {
    if (
      typeof rec.exclusiveMaximum !== "number" ||
      !Number.isFinite(rec.exclusiveMaximum)
    ) {
      return undefined;
    }
    upperNeg = maxBound(
      upperNeg,
      isInt
        ? { val: -(Math.ceil(rec.exclusiveMaximum) - 1), strict: false }
        : { val: -rec.exclusiveMaximum, strict: true }
    );
  }
  const upperVal = -upperNeg.val;
  if (
    lower.val > upperVal ||
    (lower.val === upperVal && (lower.strict || upperNeg.strict))
  ) {
    return undefined;
  }
  return { lower, upperNeg };
};

const extractLengthBounds = (
  rec: Record<string, unknown>,
  minKey: "minLength" | "minItems",
  maxKey: "maxLength" | "maxItems"
): { readonly min: number; readonly max: number } | undefined => {
  const rawMin = rec[minKey];
  const rawMax = rec[maxKey];
  let min = 0;
  let max = Number.POSITIVE_INFINITY;
  if (rawMin !== undefined) {
    if (
      typeof rawMin !== "number" ||
      !Number.isSafeInteger(rawMin) ||
      rawMin < 0
    ) {
      return undefined;
    }
    min = rawMin;
  }
  if (rawMax !== undefined) {
    if (
      typeof rawMax !== "number" ||
      !Number.isSafeInteger(rawMax) ||
      rawMax < 0
    ) {
      return undefined;
    }
    max = rawMax;
  }
  if (min > max) {
    return undefined;
  }
  return { min, max };
};

const LENGTH_KEYS = new Set(["minLength", "maxLength", "minItems", "maxItems"]);

const isEnumCompatibleWithType = (rec: Record<string, unknown>): boolean => {
  if (rec.enum === undefined) {
    return true;
  }
  if (!Array.isArray(rec.enum) || rec.enum.length === 0) {
    return false;
  }
  for (const k of Object.keys(rec)) {
    if (NUMERIC_KEYS.has(k) || LENGTH_KEYS.has(k)) {
      return false;
    }
  }
  if (rec.type === undefined) {
    return true;
  }
  const parsed = parseSchemaVal(
    plainJsonToVal(convertJsonSchemaToLionSchema({ type: rec.type }, true))
  );
  if (parsed.tag !== "ok") {
    return false;
  }
  return rec.enum.every((v) => fits(plainJsonToVal(v), parsed.value));
};

/**
 * Compares schema constraints not directly encoded in the structural schema AST.
 * Evaluates numeric and string/array length bounds directionally and fails closed
 * (`known: false`) whenever unmodeled keywords differ between `before` and `after`.
 */
export const compareSchemaConstraints = (
  before: unknown,
  after: unknown
): ConstraintCompareResult => {
  const result = { known: true, oldSubNew: true, newSubOld: true };
  const visit = (a: unknown, b: unknown): void => {
    if (canonicalSortedJson(a) === canonicalSortedJson(b)) {
      return;
    }
    if (!(isPlainObject(a) && isPlainObject(b))) {
      result.known = false;
      return;
    }
    const bothNumeric =
      (a.type === "integer" || a.type === "number") &&
      (b.type === "integer" || b.type === "number");
    const bothString = a.type === "string" && b.type === "string";
    const bothArray = a.type === "array" && b.type === "array";
    let checkedNumeric = false;
    let checkedStrLen = false;
    let checkedArrLen = false;

    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (METADATA_KEYS.has(key)) {
        continue;
      }
      const left = a[key];
      const right = b[key];
      if (key === "properties" && isPlainObject(left) && isPlainObject(right)) {
        for (const name of Object.keys(left)) {
          if (Object.hasOwn(right, name)) {
            visit(left[name], right[name]);
          }
        }
      } else if (key === "items" && left !== undefined && right !== undefined) {
        visit(left, right);
      } else if (bothNumeric && NUMERIC_KEYS.has(key)) {
        if (!checkedNumeric) {
          checkedNumeric = true;
          const ba = extractNumericBounds(a);
          const bb = extractNumericBounds(b);
          if (ba === undefined || bb === undefined) {
            result.known = false;
          } else {
            result.oldSubNew &&=
              isTighterOrEqual(ba.lower, bb.lower) &&
              isTighterOrEqual(ba.upperNeg, bb.upperNeg);
            result.newSubOld &&=
              isTighterOrEqual(bb.lower, ba.lower) &&
              isTighterOrEqual(bb.upperNeg, ba.upperNeg);
          }
        }
      } else if (bothString && (key === "minLength" || key === "maxLength")) {
        if (!checkedStrLen) {
          checkedStrLen = true;
          const la = extractLengthBounds(a, "minLength", "maxLength");
          const lb = extractLengthBounds(b, "minLength", "maxLength");
          if (la === undefined || lb === undefined) {
            result.known = false;
          } else {
            result.oldSubNew &&= la.min >= lb.min && la.max <= lb.max;
            result.newSubOld &&= lb.min >= la.min && lb.max <= la.max;
          }
        }
      } else if (bothArray && (key === "minItems" || key === "maxItems")) {
        if (!checkedArrLen) {
          checkedArrLen = true;
          const la = extractLengthBounds(a, "minItems", "maxItems");
          const lb = extractLengthBounds(b, "minItems", "maxItems");
          if (la === undefined || lb === undefined) {
            result.known = false;
          } else {
            result.oldSubNew &&= la.min >= lb.min && la.max <= lb.max;
            result.newSubOld &&= lb.min >= la.min && lb.max <= la.max;
          }
        }
      } else if (key === "enum") {
        if (!(isEnumCompatibleWithType(a) && isEnumCompatibleWithType(b))) {
          result.known = false;
        }
      } else if (
        key === "fields" &&
        a.type === "record" &&
        b.type === "record"
      ) {
        // Handled by Avro schema normalization + closed-record schemaIncludes.
      } else if (
        left === undefined ||
        right === undefined ||
        canonicalSortedJson(left) !== canonicalSortedJson(right)
      ) {
        result.known = false;
      }
    }
  };
  if (before !== undefined && after !== undefined) {
    visit(before, after);
  }
  return result;
};
