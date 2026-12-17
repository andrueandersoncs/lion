/**
 * Browser-safe canonical JSON wire helpers for `@lionlang/server`, built
 * directly on `@lionlang/core`'s collision-safe wire codec (`encodeWire`,
 * `decodeWire`, `canonicalSortedJson`).
 */

import {
  canonicalSortedJson,
  encodeWire,
  isDataVal,
  isPlainObject,
  type JsonExpr,
  type RuntimeVal,
} from "@lionlang/core";
import { type ObjectStore, StoreError } from "@lionlang/store/browser";

const EXACT_INT_RE = /^-?\d+$/;
const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: true });

export { decodeWire, encodeWire } from "@lionlang/core";

const setOwnProp = <T extends Record<string, unknown>>(
  obj: T,
  key: string,
  value: unknown
): void => {
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
};

/** Serializes any evaluated `RuntimeVal` into canonical lossless wire JSON. */
export const encodeRuntimeVal = (v: RuntimeVal): unknown => {
  if (isDataVal(v)) {
    return encodeWire(v);
  }
  if ("name" in v && typeof v.name === "string") {
    return { $runtime: v.tag, name: v.name };
  }
  return { $runtime: v.tag };
};

/** Encodes a plain JSON envelope while converting any embedded `bigint` to canonical `$rat` wire JSON. */
export const encodeWirePayload = (x: unknown): unknown => {
  if (
    x === null ||
    x === undefined ||
    typeof x === "boolean" ||
    typeof x === "number" ||
    typeof x === "string"
  ) {
    return x;
  }
  if (typeof x === "bigint") {
    return { $rat: x.toString() };
  }
  if (Array.isArray(x)) {
    return x.map(encodeWirePayload);
  }
  if (isPlainObject(x)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      if (v !== undefined) {
        setOwnProp(out, k, encodeWirePayload(v));
      }
    }
    return out;
  }
  return x;
};

/** Stringifies an HTTP/SSE payload with canonical lossless wire encoding for embedded Lion values. */
export const stringifyWirePayload = (x: unknown): string =>
  JSON.stringify(encodeWirePayload(x));

/**
 * Normalizes a wire-encoded Lion JSON program into a canonical `JsonExpr`:
 * - Leaves quoted datums `["quote", datum]` intact for the kernel's `decodeWire`.
 * - Lifts bare wire literals (`$rat`, `$hole`, `$adt`, `$unknown`, `$bel`, `$escaped`,
 *   `bigint`) in expression position to canonical kernel forms without duck-typing user objects.
 */
export const liftWireExpr = (raw: unknown): JsonExpr => {
  if (
    raw === null ||
    typeof raw === "boolean" ||
    typeof raw === "number" ||
    typeof raw === "string"
  ) {
    return raw;
  }
  if (typeof raw === "bigint") {
    return ["rat", raw.toString()];
  }
  if (Array.isArray(raw)) {
    if (raw[0] === "quote" && raw.length === 2) {
      return ["quote", encodeWirePayload(raw[1]) as JsonExpr];
    }
    return raw.map(liftWireExpr);
  }
  if (isPlainObject(raw)) {
    const keys = Object.keys(raw);
    if (keys.length === 1 && "$rat" in raw && typeof raw.$rat === "string") {
      return ["rat", raw.$rat];
    }
    if (keys.length === 1 && "$hole" in raw && typeof raw.$hole === "string") {
      return ["hole", raw.$hole];
    }
    if (
      keys.length === 1 &&
      "$unknown" in raw &&
      typeof raw.$unknown === "number"
    ) {
      return ["quote", { $unknown: raw.$unknown }];
    }
    if (
      keys.length === 1 &&
      "$bel" in raw &&
      Array.isArray(raw.$bel) &&
      raw.$bel.length === 2 &&
      typeof raw.$bel[0] === "boolean" &&
      typeof raw.$bel[1] === "boolean"
    ) {
      return ["quote", { $bel: [raw.$bel[0], raw.$bel[1]] }];
    }
    if (
      keys.length === 2 &&
      "$adt" in raw &&
      typeof raw.$adt === "string" &&
      Array.isArray(raw.args)
    ) {
      return ["quote", encodeWirePayload(raw) as JsonExpr];
    }
    if (keys.length === 1 && "$escaped" in raw && isPlainObject(raw.$escaped)) {
      return ["quote", encodeWirePayload(raw) as JsonExpr];
    }
    const out: Record<string, JsonExpr> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined) {
        setOwnProp(out, k, liftWireExpr(v));
      }
    }
    return out;
  }
  throw new TypeError(`Unsupported Lion expression value: ${typeof raw}`);
};

/**
 * Parses a JSON string while preserving integer tokens outside IEEE-754 safe
 * integer bounds (`±(2^53 - 1)`) as exact `{ $rat: "<digits>" }` wire literals.
 */
export const parseExactJson = (raw: string): unknown =>
  JSON.parse(
    raw,
    (_key: string, value: unknown, context?: { readonly source?: string }) => {
      if (
        typeof value === "number" &&
        typeof context?.source === "string" &&
        EXACT_INT_RE.test(context.source) &&
        !Number.isSafeInteger(value)
      ) {
        return { $rat: context.source };
      }
      return value;
    }
  );

/** Reads and parses a canonical JSON object from an `ObjectStore`, returning `undefined` if absent. */
export const readJsonObject = async <T>(
  store: ObjectStore,
  path: string,
  label: string
): Promise<T | undefined> => {
  const bytes = await store.get(path);
  if (bytes === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(utf8Dec.decode(bytes)) as T;
  } catch (error) {
    throw new StoreError(`Corrupt JSON in ${label}`, "CORRUPT_DATA", {
      cause: error,
    });
  }
};

/** Writes a value as canonical key-sorted UTF-8 JSON to an `ObjectStore`. */
export const writeJsonObject = async (
  store: ObjectStore,
  path: string,
  value: unknown
): Promise<void> => {
  await store.put(path, utf8Enc.encode(canonicalSortedJson(value)));
};
