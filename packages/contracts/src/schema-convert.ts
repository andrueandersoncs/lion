/**
 * Converts JSON Schema and Apache Avro 1.12 definitions into canonical 5-in-1
 * `@lionlang/core` schema data (`"str"`, `"int"`, `"rat"`, `"bool"`, `"null"`,
 * `"any"`, `["opt", ...]`, `["arr", ...]`, `["obj", ...]`, `["or", ...]`,
 * `["enum", ...]`), plus closed-record pair alignment for directional subtyping.
 */

import {
  encodeWire,
  isPlainObject,
  type JsonExpr,
  ratFromNumber,
  type Schema,
  V_NULL,
  type Val,
  vArr,
  vBool,
  vObj,
  vRat,
  vStr,
} from "@lionlang/core";

const NEVER_SCHEMA: Schema = Object.freeze({
  tag: "not" as const,
  inner: Object.freeze({ tag: "any" as const }),
});

/** Converts plain JSON values directly into canonical `@lionlang/core` `Val` without wire-tag interpretation. */
export const plainJsonToVal = (x: unknown): Val => {
  if (x === null || x === undefined) {
    return V_NULL;
  }
  if (typeof x === "boolean") {
    return vBool(x);
  }
  if (typeof x === "number") {
    return vRat(ratFromNumber(x));
  }
  if (typeof x === "string") {
    return vStr(x);
  }
  if (Array.isArray(x)) {
    return vArr(x.map(plainJsonToVal));
  }
  if (isPlainObject(x)) {
    return vObj(
      Object.entries(x).map(([k, fv]) => [k, plainJsonToVal(fv)] as const)
    );
  }
  return V_NULL;
};

/** Wraps a canonical schema datum in a collision-safe `["quote", ...]` S-expression. */
export const quoteSchemaDatum = (schema: JsonExpr): JsonExpr => [
  "quote",
  encodeWire(plainJsonToVal(schema)) as JsonExpr,
];

const foldOr = (branches: readonly JsonExpr[]): JsonExpr => {
  if (branches.length === 0) {
    return "any";
  }
  let acc = branches.at(-1) as JsonExpr;
  for (let i = branches.length - 2; i >= 0; i -= 1) {
    acc = ["or", branches[i] as JsonExpr, acc];
  }
  return acc;
};

const convertPrimitiveJsonType = (
  t: unknown,
  rec: Record<string, unknown>,
  relaxDefaults: boolean
): JsonExpr => {
  if (t === "null") {
    return "null";
  }
  if (t === "string") {
    return "str";
  }
  if (t === "integer") {
    return "int";
  }
  if (t === "number") {
    return "rat";
  }
  if (t === "boolean") {
    return "bool";
  }
  if (t === "array") {
    return ["arr", convertJsonSchemaToLionSchema(rec.items, relaxDefaults)];
  }
  if (t === "object" || isPlainObject(rec.properties)) {
    const reqSet = new Set<string>(
      Array.isArray(rec.required) ? rec.required.map(String) : []
    );
    const shape: Record<string, JsonExpr> = {};
    if (isPlainObject(rec.properties)) {
      for (const [k, v] of Object.entries(rec.properties)) {
        const sub = convertJsonSchemaToLionSchema(v, relaxDefaults);
        const hasDefault =
          relaxDefaults && isPlainObject(v) && Object.hasOwn(v, "default");
        shape[k] = reqSet.has(k) && !hasDefault ? sub : ["opt", sub];
      }
    }
    return ["obj", shape];
  }
  return "any";
};

/** Converts a JSON Schema object into a canonical `@lionlang/core` schema datum. */
export const convertJsonSchemaToLionSchema = (
  raw: unknown,
  relaxDefaults = false
): JsonExpr => {
  if (!isPlainObject(raw)) {
    return "any";
  }
  const enumVals = raw.enum;
  if (Array.isArray(enumVals) && enumVals.length > 0) {
    return [
      "enum",
      ...enumVals.map((v) => encodeWire(plainJsonToVal(v)) as JsonExpr),
    ];
  }
  if (Array.isArray(raw.oneOf) && raw.oneOf.length > 0) {
    return foldOr(
      raw.oneOf.map((branch) =>
        convertJsonSchemaToLionSchema(branch, relaxDefaults)
      )
    );
  }
  if (Array.isArray(raw.anyOf) && raw.anyOf.length > 0) {
    return foldOr(
      raw.anyOf.map((branch) =>
        convertJsonSchemaToLionSchema(branch, relaxDefaults)
      )
    );
  }
  if (Array.isArray(raw.type) && raw.type.length > 0) {
    return foldOr(
      raw.type.map((branch) =>
        convertPrimitiveJsonType(branch, raw, relaxDefaults)
      )
    );
  }
  return convertPrimitiveJsonType(raw.type, raw, relaxDefaults);
};

/** Converts an Apache Avro 1.12 record, enum, array, union, or primitive schema into a canonical `@lionlang/core` schema datum. */
export const convertAvroToLionSchema = (
  raw: unknown,
  relaxDefaults = false
): JsonExpr => {
  if (raw === "null") {
    return "null";
  }
  if (raw === "string") {
    return "str";
  }
  if (raw === "int" || raw === "long") {
    return "int";
  }
  if (raw === "float" || raw === "double") {
    return "rat";
  }
  if (raw === "boolean") {
    return "bool";
  }
  if (Array.isArray(raw)) {
    return foldOr(raw.map((x) => convertAvroToLionSchema(x, relaxDefaults)));
  }
  if (!isPlainObject(raw)) {
    return "any";
  }
  const t = raw.type;
  if (t === "enum" && Array.isArray(raw.symbols)) {
    return ["enum", ...raw.symbols.map(String)];
  }
  if (t === "array") {
    return ["arr", convertAvroToLionSchema(raw.items, relaxDefaults)];
  }
  if (t === "record") {
    const shape: Record<string, JsonExpr> = {};
    if (Array.isArray(raw.fields)) {
      for (const f of raw.fields) {
        if (isPlainObject(f)) {
          const fName = String(f.name ?? "");
          if (fName.length === 0) {
            continue;
          }
          const inner = convertAvroToLionSchema(f.type, relaxDefaults);
          const hasDefault = Object.hasOwn(f, "default");
          shape[fName] = hasDefault ? ["opt", inner] : inner;
        }
      }
    }
    return ["obj", shape];
  }
  return t === undefined || t === raw
    ? "any"
    : convertAvroToLionSchema(t, relaxDefaults);
};

/**
 * Aligns two parsed `@lionlang/core` schemas onto a shared closed-record key universe
 * by inserting `[k, not(any)]` in `optionalFields` for keys absent from one side.
 * This preserves exact closed-record compatibility (`Old <= New` vs `New <= Old`)
 * under `@lionlang/core`'s open-object `schemaIncludes` relation.
 */
export const closeObjectPair = (
  a: Schema,
  b: Schema
): readonly [Schema, Schema] => {
  if (a.tag === "obj" && b.tag === "obj") {
    const aReq = new Map(a.fields);
    const aOpt = new Map(a.optionalFields ?? []);
    const bReq = new Map(b.fields);
    const bOpt = new Map(b.optionalFields ?? []);
    const allKeys = [
      ...new Set([
        ...aReq.keys(),
        ...aOpt.keys(),
        ...bReq.keys(),
        ...bOpt.keys(),
      ]),
    ].sort();

    const nextAReq: [string, Schema][] = [];
    const nextAOpt: [string, Schema][] = [];
    const nextBReq: [string, Schema][] = [];
    const nextBOpt: [string, Schema][] = [];

    for (const k of allKeys) {
      const aSchema = aReq.get(k) ?? aOpt.get(k);
      const bSchema = bReq.get(k) ?? bOpt.get(k);
      if (aSchema !== undefined && bSchema !== undefined) {
        const [ca, cb] = closeObjectPair(aSchema, bSchema);
        if (aReq.has(k)) {
          nextAReq.push([k, ca]);
        } else {
          nextAOpt.push([k, ca]);
        }
        if (bReq.has(k)) {
          nextBReq.push([k, cb]);
        } else {
          nextBOpt.push([k, cb]);
        }
      } else if (aSchema !== undefined) {
        if (aReq.has(k)) {
          nextAReq.push([k, aSchema]);
        } else {
          nextAOpt.push([k, aSchema]);
        }
        nextBOpt.push([k, NEVER_SCHEMA]);
      } else if (bSchema !== undefined) {
        nextAOpt.push([k, NEVER_SCHEMA]);
        if (bReq.has(k)) {
          nextBReq.push([k, bSchema]);
        } else {
          nextBOpt.push([k, bSchema]);
        }
      }
    }

    return [
      nextAOpt.length > 0
        ? { tag: "obj", fields: nextAReq, optionalFields: nextAOpt }
        : { tag: "obj", fields: nextAReq },
      nextBOpt.length > 0
        ? { tag: "obj", fields: nextBReq, optionalFields: nextBOpt }
        : { tag: "obj", fields: nextBReq },
    ];
  }
  if (a.tag === "arr" && b.tag === "arr") {
    const [ea, eb] = closeObjectPair(a.elem, b.elem);
    return [
      { tag: "arr", elem: ea },
      { tag: "arr", elem: eb },
    ];
  }
  if (a.tag === "or" && b.tag === "or") {
    const [la, lb] = closeObjectPair(a.left, b.left);
    const [ra, rb] = closeObjectPair(a.right, b.right);
    return [
      { tag: "or", left: la, right: ra },
      { tag: "or", left: lb, right: rb },
    ];
  }
  if (a.tag === "obj" && b.tag === "or") {
    if (b.left.tag === "obj") {
      const [ca, cb] = closeObjectPair(a, b.left);
      return [ca, { tag: "or", left: cb, right: b.right }];
    }
    if (b.right.tag === "obj") {
      const [ca, cb] = closeObjectPair(a, b.right);
      return [ca, { tag: "or", left: b.left, right: cb }];
    }
  }
  if (a.tag === "or" && b.tag === "obj") {
    if (a.left.tag === "obj") {
      const [ca, cb] = closeObjectPair(a.left, b);
      return [{ tag: "or", left: ca, right: a.right }, cb];
    }
    if (a.right.tag === "obj") {
      const [ca, cb] = closeObjectPair(a.right, b);
      return [{ tag: "or", left: a.left, right: ca }, cb];
    }
  }
  return [a, b];
};
