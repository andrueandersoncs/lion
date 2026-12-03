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
import { classifyWireKeys, DAG_TAG, DEFAULT_DAG_MAX_DEPTH, DEFAULT_DAG_MAX_EXPANDED_NODES, ESCAPED_TAG, RATIONAL_TAG, SCALARSET_TAG, validateDagBudget, validateDagReference, validateRationalPair, wrapWireRecord } from "@/evaluation/wire-kernel";
import { DIGITS, Exact, fromRational, ratio } from "@/numbers/exact";
import { ScalarsetAtom } from "@/logic/terms";

export interface WireDagOptions {
  readonly maxDepth?: number;
  readonly maxExpandedNodes?: number;
}

export interface WireDagDocument {
  readonly "$lion/dag": 1;
  readonly nodes: readonly WireDagRecord[];
  readonly root: number;
}

export type WireDagRecord = readonly [0, boolean | null | number | string] | readonly [1, readonly number[]] | readonly [2, readonly number[]];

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

const dagError = (message: string): Effect.Effect<never, LogicError> =>
  Effect.fail(new LogicError({ message }));

const internDagRecord = (records: WireDagRecord[], index: Map<string, number>, record: WireDagRecord): number => {
  const key = JSON.stringify(record);
  const hit = (index).get(key);
  if (hit !== undefined) {
    return hit;
  }
  const id = (records).length;
  (records).push(record);
  (index).set(key, id);
  return id;
};

const encodeDagNode = (records: WireDagRecord[], index: Map<string, number>, value: unknown): number => {
  if ((value === null) || ((typeof value) !== "object")) {
    return internDagRecord(records, index, ([0, value] as WireDagRecord));
  }
  if (Array.isArray(value)) {
    const refs = (value).map(((item) => encodeDagNode(records, index, item)));
    return internDagRecord(records, index, ([1, refs] as WireDagRecord));
  }
  const refs: number[] = [];
  for (const [k, v] of Object.entries((value as Record<string, unknown>))) {
    (refs).push(internDagRecord(records, index, ([0, k] as WireDagRecord)));
    (refs).push(encodeDagNode(records, index, v));
  }
  return internDagRecord(records, index, ([2, refs] as WireDagRecord));
};

/** Opt-in valid-JSON content-addressed acyclic DAG compression for Lion wire values (`$lion/dag` v1). Ideal for repeated `why`/proof trees; keep standard `encodeWire` default for shallow specs. */
export const encodeWireDag = (value: unknown): WireDagDocument => {
  const wired = encodeWire((value === undefined ? null : value));
  const records: WireDagRecord[] = [];
  const index = new Map<string, number>();
  const root = encodeDagNode(records, index, wired);
  const doc: Record<string, unknown> = {  };
  doc[DAG_TAG] = 1;
  doc["nodes"] = records;
  doc["root"] = root;
  return (doc as unknown) as WireDagDocument;
};

const checkDagBudget = (nodes: number, maxNodes: number, depth: number, maxDepth: number): Effect.Effect<void, LogicError> => {
  const status = validateDagBudget(nodes, maxNodes, depth, maxDepth);
  if (status === "nodes-exceeded") {
    return dagError(`Wire DAG expansion exceeded budget of ${maxNodes} nodes.`);
  }
  if (status === "depth-exceeded") {
    return dagError(`Wire DAG nesting exceeded maximum depth of ${maxDepth}.`);
  }
  return Effect.succeed(undefined);
};

const asDagInt = (value: unknown): number | undefined => {
  if ((typeof value) === "number") {
    return value;
  }
  if ((value instanceof Exact) && (value.d === BigInt(1))) {
    return Number(value.n);
  }
  return undefined;
};

const decodeDagArrayRecord = (payload: unknown, idx: number, values: readonly unknown[], counts: readonly number[], depths: readonly number[], maxNodes: number, maxDepth: number): Effect.Effect<{ readonly count: number; readonly depth: number; readonly value: unknown[] }, LogicError> =>
  Effect.gen(function* () {
  if (!(Array.isArray(payload))) {
    return yield* dagError("Wire DAG array record expects a list of references.");
  }
  let total: number = 1;
  let maxChildDepth: number = 0;
  const out: unknown[] = [];
  for (const rawRef of payload) {
    const ref = asDagInt(rawRef);
    if ((ref === undefined) || !(validateDagReference(ref, idx))) {
      return yield* dagError(`Wire DAG reference ${rawRef} must name an earlier record.`);
    }
    total += (counts[ref] ?? 1);
    const childDepth = (depths[ref] ?? 0) + 1;
    if (childDepth > maxChildDepth) {
      maxChildDepth = childDepth;
    }
    yield* checkDagBudget(total, maxNodes, maxChildDepth, maxDepth);
    (out).push(values[ref]);
  }
  return { "count": total, "depth": maxChildDepth, "value": out };
});

const decodeDagObjectRecord = (payload: unknown, idx: number, values: readonly unknown[], counts: readonly number[], depths: readonly number[], maxNodes: number, maxDepth: number): Effect.Effect<{ readonly count: number; readonly depth: number; readonly value: Record<string, unknown> }, LogicError> =>
  Effect.gen(function* () {
  if (!(Array.isArray(payload)) || (((payload).length % 2) !== 0)) {
    return yield* dagError("Wire DAG object record expects an even list of key/value references.");
  }
  let total: number = 1;
  let maxChildDepth: number = 0;
  const out: Record<string, unknown> = {  };
  const seen = new Set<string>();
  for (let i = 0; i < (payload).length; i += 2) {
    const kRef = asDagInt(payload[i]);
    const vRef = asDagInt(payload[(i + 1)]);
    if ((kRef === undefined) || !(validateDagReference(kRef, idx)) || (vRef === undefined) || !(validateDagReference(vRef, idx))) {
      return yield* dagError("Wire DAG object references must name earlier records.");
    }
    const key = values[kRef];
    if ((typeof key) !== "string") {
      return yield* dagError("Wire DAG object key reference must point to a string.");
    }
    if ((seen).has(key)) {
      return yield* dagError(`Wire DAG object contains duplicate key "${key}".`);
    }
    (seen).add(key);
    total += (1 + (counts[vRef] ?? 1));
    const childDepth = (depths[vRef] ?? 0) + 1;
    if (childDepth > maxChildDepth) {
      maxChildDepth = childDepth;
    }
    yield* checkDagBudget(total, maxNodes, maxChildDepth, maxDepth);
    out[key] = values[vRef];
  }
  return { "count": total, "depth": maxChildDepth, "value": out };
});

const decodeDagRecordAt = (record: unknown, idx: number, values: unknown[], counts: number[], depths: number[], maxNodes: number, maxDepth: number): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
  if (!(Array.isArray(record)) || ((record).length !== 2)) {
    return yield* dagError("Wire DAG record must be a [kind, payload] pair.");
  }
  const kind = asDagInt(record[0]);
  const payload = record[1];
  if (kind === 0) {
    if (Array.isArray(payload) || isPlainRecord(payload)) {
      return yield* dagError("Wire DAG scalar record cannot hold a container.");
    }
    (values).push(payload);
    (counts).push(1);
    (depths).push(0);
    return;
  }
  if (kind === 1) {
    const res = yield* decodeDagArrayRecord(payload, idx, values, counts, depths, maxNodes, maxDepth);
    (values).push(res.value);
    (counts).push(res.count);
    (depths).push(res.depth);
    return;
  }
  if (kind === 2) {
    const res = yield* decodeDagObjectRecord(payload, idx, values, counts, depths, maxNodes, maxDepth);
    (values).push(res.value);
    (counts).push(res.count);
    (depths).push(res.depth);
    return;
  }
  return yield* dagError(`Unknown wire DAG record kind: ${kind}.`);
});

/** Decodes an opt-in `$lion/dag` v1 document in a single linear pass, enforcing strict forward-only acyclicity (`ref < idx`) and mandatory node/depth budgets before restoring exact Lion values via `decodeWire`. */
export const decodeWireDag = (document: unknown, options?: WireDagOptions): Effect.Effect<unknown, LogicError> =>
  Effect.gen(function* () {
  if (!(isPlainRecord(document))) {
    return yield* dagError("Wire DAG document must be a JSON object.");
  }
  if (asDagInt(document[DAG_TAG]) !== 1) {
    return yield* dagError("Wire DAG document requires \"$lion/dag\": 1.");
  }
  const nodes = document["nodes"];
  const root = asDagInt(document["root"]);
  if (!(Array.isArray(nodes))) {
    return yield* dagError("Wire DAG document requires a \"nodes\" array.");
  }
  if ((root === undefined) || !(validateDagReference(root, (nodes).length))) {
    return yield* dagError("Wire DAG root index is out of bounds.");
  }
  const maxNodes = options?.maxExpandedNodes ?? DEFAULT_DAG_MAX_EXPANDED_NODES;
  const maxDepth = options?.maxDepth ?? DEFAULT_DAG_MAX_DEPTH;
  const values: unknown[] = [];
  const counts: number[] = [];
  const depths: number[] = [];
  for (let idx = 0; idx < (nodes).length; idx += 1) {
    yield* decodeDagRecordAt(nodes[idx], idx, values, counts, depths, maxNodes, maxDepth);
  }
  return yield* decodeWire(values[root]);
});

/** Serializes a Lion value using opt-in acyclic DAG compression (`encodeWireDag`) to compact JSON text. */
export const stringifyWireDag = (value: unknown, space?: number | string): string =>
  JSON.stringify(encodeWireDag(value), null, space);

/** Parses opt-in `$lion/dag` JSON text back into an exact Lion value with bounded expansion decoding. */
export const parseWireDag = (text: string, options?: WireDagOptions): Effect.Effect<unknown, LogicError> =>
  Effect.flatMap(readJson(text), ((doc) => decodeWireDag(doc, options)));
