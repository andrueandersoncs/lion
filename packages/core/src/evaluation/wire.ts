// Generated from specs/wire.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lossless JSON wire encoding and decoding for Lion values, preserving exact non-terminating rationals and arbitrary-precision integers across JSON.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isWireRationalOk accepts only status 'ok' and rejects every error status (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { readJson } from "@/evaluation/reading";
import { classifyWireKeys, ESCAPED_TAG, RATIONAL_TAG, SCALARSET_TAG, validateRationalPair, wrapWireRecord } from "@/evaluation/wire-kernel";
import { DIGITS, Exact, fromRational, ratio } from "@/numbers/exact";
import { ScalarsetAtom } from "@/logic/terms";

/** Whether a wire rational validation status represents a valid rational pair. */
const isWireRationalOk = (status: string): boolean =>
  status === "ok";

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  ((typeof value) === "object") && (value !== null) && !(Array.isArray(value)) && !((value instanceof Exact)) && !((value instanceof ScalarsetAtom));

/** Converts a Lion value into a plain JSON-safe value where every `Exact` number is represented losslessly as `{"$lion/rational": ["n", "d"]}`. */
export const encodeWire = (value: unknown): unknown => {
  if (value instanceof Exact) {
    const tagged: Record<string, unknown> = {  };
    tagged[RATIONAL_TAG] = [value.n.toString(), value.d.toString()];
    return tagged;
  }
  if (value instanceof ScalarsetAtom) {
    const tagged: Record<string, unknown> = {  };
    tagged[SCALARSET_TAG] = [value.domain, value.index, value.size];
    return tagged;
  }
  if (Array.isArray(value)) {
    return (value).map(encodeWire);
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {  };
    for (const [key, item] of Object.entries(value)) {
      out[key] = encodeWire(item);
    }
    return wrapWireRecord(out);
  }
  return value;
};

const decodeRationalPair = (pair: unknown): Effect.Effect<unknown, LogicError> => {
  const status = validateRationalPair(pair, DIGITS);
  if (!(isWireRationalOk(status))) {
    let message: string = "Wire rational denominator cannot be zero.";
    if (status === "bad-pair") {
      message = "Wire rational expects a two-string numerator and denominator pair.";
    } else if (status === "too-many-digits") {
      message = `Wire rational exceeds the limit of ${DIGITS} digits.`;
    }
    return Effect.fail(new LogicError({ message }));
  }
  const tuple = pair as readonly [string, string];
  return Effect.succeed(fromRational(ratio(BigInt(tuple[0]), BigInt(tuple[1]))));
};

const decodeScalarsetTuple = (tuple: unknown): Effect.Effect<unknown, LogicError> => {
  if (!(Array.isArray(tuple)) || (tuple.length !== 3) || ((typeof tuple[0]) !== "string") || !(Number.isInteger(tuple[1])) || !(Number.isInteger(tuple[2]))) {
    return Effect.fail(new LogicError({ "message": "Wire scalarset expects a [domain, index, size] triple." }));
  }
  const domain = tuple[0] as string;
  const index = tuple[1] as number;
  const size = tuple[2] as number;
  if ((size < 0) || (index < 0) || (index >= size)) {
    return Effect.fail(new LogicError({ "message": "Wire scalarset index is out of bounds for its domain size." }));
  }
  return Effect.succeed(new ScalarsetAtom(domain, index, size));
};

/** Decodes a wire-encoded JSON value back into a Lion value, restoring rationals and unwrapping escaped records. */
export const decodeWire = (value: unknown): Effect.Effect<unknown, LogicError> =>
  Effect.suspend((() => {
  if (Array.isArray(value)) {
    return Effect.forEach(value, decodeWire);
  }
  if (!(isPlainRecord(value))) {
    return Effect.succeed(value);
  }
  const kind = classifyWireKeys(Object.keys(value));
  if (kind === "rational") {
    return decodeRationalPair(value[RATIONAL_TAG]);
  }
  if (kind === "scalarset") {
    return decodeScalarsetTuple(value[SCALARSET_TAG]);
  }
  if (kind === "escaped") {
    const inner = value[ESCAPED_TAG];
    if (!(isPlainRecord(inner))) {
      return Effect.fail(new LogicError({ "message": "Wire escaped value must be a JSON record." }));
    }
    return decodeRecordEntries(inner);
  }
  return decodeRecordEntries(value);
}));

const decodeRecordEntries = (record: Record<string, unknown>): Effect.Effect<Record<string, unknown>, LogicError> =>
  Effect.map(Effect.forEach(Object.entries(record), ((entry) => Effect.map(decodeWire(entry[1]), ((decoded) => [entry[0], decoded] as const)))), ((entries) => Object.fromEntries(entries)));

/** Serializes any Lion data value (including non-terminating rationals) to JSON text. */
export const stringifyWire = (value: unknown, space?: number | string): string =>
  JSON.stringify(encodeWire((value === undefined ? null : value)), null, space);

/** Parses wire JSON text back into an exact Lion value. */
export const parseWire = (text: string): Effect.Effect<unknown, LogicError> =>
  Effect.flatMap(readJson(text), decodeWire);
