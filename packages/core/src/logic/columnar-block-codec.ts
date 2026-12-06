// Generated from specs/columnar-block-codec.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Version-tagged column-transposed dictionary/RLE/delta + deflate-raw block codec for Prolly and LsmSpine SST leaf blocks with embedded SHA-256 payload verification and v1 row-JSON backward compatibility.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Columnar codec threshold and non-expansion gates guarantee small blocks stay v1 and accepted v2 blocks strictly shrink (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { errorMessage, LogicError } from "@/errors/evaluation";
import { type ProllyEntry, type ProllyLeafNode, type ProllyNode, prollyOpError } from "@/logic/prolly";
import { clampColumnarRowThreshold, COLUMNAR_BLOCK_VERSION, DEFAULT_COLUMNAR_ROW_THRESHOLD, deltaStepDecode, deltaStepEncode, isDictWorthwhile, isRleWorthwhile, LEGACY_BLOCK_VERSION, shouldAcceptCompressedBytes, shouldUseColumnarBlock } from "@/logic/spine-kernel";

export interface BlockCodec {
  readonly decode: (
    bytes: Uint8Array,
    label: string
  ) => Effect.Effect<ProllyNode, LogicError>;
  readonly encode: (node: ProllyNode) => Effect.Effect<Uint8Array, LogicError>;
}

export interface ColumnarBlockCodecOptions {
  /** Compress v2 columnar JSON payloads with Web Standard `deflate-raw` (default `true`). */
  readonly deflate?: boolean;
  /** Minimum leaf entry count before v2 columnar encoding activates (default `64`). */
  readonly minRows?: number;
}

export interface ProllyBlockInfo {
  readonly byteLength: number;
  readonly compressed: boolean;
  readonly version: 1 | 2;
}

interface RleColumn {
  readonly enc: "rle";
  readonly runs: readonly (readonly [unknown, number])[];
}

interface DeltaColumn {
  readonly enc: "delta";
  readonly vals: readonly number[];
}

interface DictColumn {
  readonly dict: readonly unknown[];
  readonly enc: "dict";
  readonly idx: readonly number[];
}

interface RawColumn {
  readonly enc: "raw";
  readonly vals: readonly unknown[];
}

interface SpineColumnarPayload {
  readonly cols: readonly EncodedColumn[];
  readonly kp: string;
  readonly ks: readonly string[];
  readonly mode: "spine";
  readonly n: number;
  readonly rk?: EncodedColumn;
  readonly v: 2;
  readonly w: EncodedColumn;
}

interface FactColumnarPayload {
  readonly cols: readonly EncodedColumn[];
  readonly kp: string;
  readonly ks: readonly string[];
  readonly mode: "fact";
  readonly n: number;
  readonly v: 2;
}

interface KvColumnarPayload {
  readonly kp: string;
  readonly ks: readonly string[];
  readonly mode: "kv";
  readonly n: number;
  readonly v: 2;
  readonly vals: EncodedColumn;
}

interface ParsedSpineRow {
  readonly k: string;
  readonly t: readonly unknown[];
  readonly w: number;
}

type EncodedColumn = RleColumn | DeltaColumn | DictColumn | RawColumn;

type ColumnarLeafPayload = SpineColumnarPayload | FactColumnarPayload | KvColumnarPayload;

const LCB2_MAGIC_0 = 76;

const LCB2_MAGIC_1 = 67;

const LCB2_MAGIC_2 = 66;

const LCB2_MAGIC_3 = 50;

const LCB2_HEADER_BYTES = 38;

const codecEncoder = new TextEncoder();

const codecDecoder = new TextDecoder();

const corruptBlockError = (label: string, detail: string): LogicError =>
  prollyOpError("read", `${label} (${detail})`);

const hasLcbPrefix = (bytes: Uint8Array): boolean =>
  (bytes.byteLength >= 4) && (bytes[0] === LCB2_MAGIC_0) && (bytes[1] === LCB2_MAGIC_1) && (bytes[2] === LCB2_MAGIC_2);

/** Returns true when `bytes` carries a valid LCB2 version-2 columnar Prolly block header. */
export const isColumnarBlockV2 = (bytes: Uint8Array): boolean =>
  (bytes.byteLength >= LCB2_HEADER_BYTES) && hasLcbPrefix(bytes) && (bytes[3] === LCB2_MAGIC_3) && (bytes[4] === COLUMNAR_BLOCK_VERSION);

/** Inspects serialized Prolly block bytes to report format version (`1` or `2`), compression status, and byte size. */
export const inspectProllyBlock = (bytes: Uint8Array): ProllyBlockInfo =>
  isColumnarBlockV2(bytes) ? { "byteLength": bytes.byteLength, "compressed": bytes[5] === 1, "version": COLUMNAR_BLOCK_VERSION as 2 } : { "byteLength": bytes.byteLength, "compressed": false, "version": LEGACY_BLOCK_VERSION as 1 };

const sha256Raw = (bytes: Uint8Array, label: string): Effect.Effect<Uint8Array, LogicError> =>
  Effect.tryPromise({ "catch": (err) => corruptBlockError(label, errorMessage(err)), "try": async () => {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return new Uint8Array(digest);
} });

const digestsMatch = (header: Uint8Array, actual: Uint8Array): boolean => {
  if (actual.byteLength !== 32) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < 32; i += 1) {
    diff = diff | ((header[(6 + i)] ?? 0) ^ (actual[i] ?? 0));
  }
  return diff === 0;
};

const deflateRawBytes = (bytes: Uint8Array): Effect.Effect<Uint8Array | undefined, LogicError> => {
  if ((typeof CompressionStream) === "undefined") {
    return Effect.succeed(undefined);
  }
  return Effect.tryPromise({ "catch": (err) => corruptBlockError("deflate-raw", errorMessage(err)), "try": async () => {
  const cs = new CompressionStream("deflate-raw");
  const stream = ((new Blob([new Uint8Array(bytes)])).stream()).pipeThrough(cs);
  const buf = await (new Response(stream)).arrayBuffer();
  return new Uint8Array(buf);
} });
};

const inflateRawBytes = (bytes: Uint8Array, label: string): Effect.Effect<Uint8Array, LogicError> => {
  if ((typeof DecompressionStream) === "undefined") {
    return Effect.fail(corruptBlockError(label, "DecompressionStream unavailable"));
  }
  return Effect.tryPromise({ "catch": (err) => corruptBlockError(label, errorMessage(err)), "try": async () => {
  const ds = new DecompressionStream("deflate-raw");
  const stream = ((new Blob([new Uint8Array(bytes)])).stream()).pipeThrough(ds);
  const buf = await (new Response(stream)).arrayBuffer();
  return new Uint8Array(buf);
} });
};

const extractCommonPrefix = (keys: readonly string[]): string => {
  if (keys.length === 0) {
    return "";
  }
  let prefix = keys[0] ?? "";
  for (let i = 1; i < keys.length; i += 1) {
    {
      const k = keys[i] ?? "";
      while ((prefix.length > 0) && !(k.startsWith(prefix))) {
        prefix = prefix.slice(0, (prefix.length - 1));
      }
      if (prefix.length === 0) {
        return "";
      }
    }
  }
  return prefix;
};

const tryEncodeRle = (values: readonly unknown[]): RleColumn | undefined => {
  const n = values.length;
  if (n === 0) {
    return undefined;
  }
  const runs = [] as (readonly [unknown, number])[];
  let curVal = values[0];
  let curKey = JSON.stringify(curVal);
  let curCount = 1;
  for (let i = 1; i < n; i += 1) {
    {
      const val = values[i];
      const key = JSON.stringify(val);
      if (key === curKey) {
        curCount += 1;
      } else {
        {
          runs.push([curVal, curCount]);
          curVal = val;
          curKey = key;
          curCount = 1;
        }
      }
    }
  }
  runs.push([curVal, curCount]);
  return isRleWorthwhile(runs.length, n) ? { "enc": "rle", runs } : undefined;
};

const tryEncodeDelta = (values: readonly unknown[]): DeltaColumn | undefined => {
  const n = values.length;
  if (n === 0) {
    return undefined;
  }
  const deltas = [] as number[];
  let prev = 0;
  for (let i = 0; i < n; i += 1) {
    {
      const val = values[i];
      if (((typeof val) !== "number") || !(Number.isSafeInteger(val))) {
        return undefined;
      }
      const delta = deltaStepEncode(prev, val);
      if (!(Number.isSafeInteger(delta))) {
        return undefined;
      }
      deltas.push(delta);
      prev = val;
    }
  }
  return { "enc": "delta", "vals": deltas };
};

const tryEncodeDict = (values: readonly unknown[]): DictColumn | undefined => {
  const n = values.length;
  const dict = [] as unknown[];
  const idx = [] as number[];
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i += 1) {
    {
      const val = values[i];
      const key = JSON.stringify(val);
      let slot = seen.get(key);
      if (slot === undefined) {
        {
          slot = dict.length;
          seen.set(key, slot);
          dict.push(val);
        }
      }
      idx.push(slot);
    }
  }
  return isDictWorthwhile(dict.length, n) ? { dict, "enc": "dict", idx } : undefined;
};

const encodeColumn = (values: readonly unknown[]): EncodedColumn => {
  const rle = tryEncodeRle(values);
  if (rle !== undefined) {
    return rle;
  }
  const delta = tryEncodeDelta(values);
  if (delta !== undefined) {
    return delta;
  }
  const dict = tryEncodeDict(values);
  if (dict !== undefined) {
    return dict;
  }
  return { "enc": "raw", "vals": values };
};

const decodeRleColumn = (col: RleColumn, expectedLen: number, label: string): Effect.Effect<unknown[], LogicError> => {
  if (!(Array.isArray(col.runs))) {
    return Effect.fail(corruptBlockError(label, "invalid RLE runs"));
  }
  const out = [] as unknown[];
  for (const run of col.runs) {
    {
      if (!(Array.isArray(run)) || (run.length !== 2)) {
        return Effect.fail(corruptBlockError(label, "malformed RLE run"));
      }
      const val = run[0];
      const count = run[1];
      if (((typeof count) !== "number") || !(Number.isInteger(count)) || (count <= 0) || ((out.length + count) > expectedLen)) {
        return Effect.fail(corruptBlockError(label, "invalid RLE count"));
      }
      for (let j = 0; j < count; j += 1) {
        out.push(val);
      }
    }
  }
  if (out.length !== expectedLen) {
    return Effect.fail(corruptBlockError(label, "RLE length mismatch"));
  }
  return Effect.succeed(out);
};

const decodeDeltaColumn = (col: DeltaColumn, expectedLen: number, label: string): Effect.Effect<unknown[], LogicError> => {
  if (!(Array.isArray(col.vals)) || (col.vals.length !== expectedLen)) {
    return Effect.fail(corruptBlockError(label, "delta length mismatch"));
  }
  const out = [] as unknown[];
  let prev = 0;
  for (const d of col.vals) {
    {
      if ((typeof d) !== "number") {
        return Effect.fail(corruptBlockError(label, "non-numeric delta"));
      }
      prev = deltaStepDecode(prev, d);
      out.push(prev);
    }
  }
  return Effect.succeed(out);
};

const decodeDictColumn = (col: DictColumn, expectedLen: number, label: string): Effect.Effect<unknown[], LogicError> => {
  if (!(Array.isArray(col.dict)) || !(Array.isArray(col.idx)) || (col.idx.length !== expectedLen)) {
    return Effect.fail(corruptBlockError(label, "dict length mismatch"));
  }
  const out = [] as unknown[];
  const dictLen = col.dict.length;
  for (const slot of col.idx) {
    {
      if (((typeof slot) !== "number") || !(Number.isInteger(slot)) || (slot < 0) || (slot >= dictLen)) {
        return Effect.fail(corruptBlockError(label, "dict index bounds"));
      }
      out.push(col.dict[slot]);
    }
  }
  return Effect.succeed(out);
};

const decodeColumn = (col: EncodedColumn, expectedLen: number, label: string): Effect.Effect<unknown[], LogicError> => {
  if ((col === null) || ((typeof col) !== "object")) {
    return Effect.fail(corruptBlockError(label, "invalid column object"));
  }
  if (col.enc === "rle") {
    return decodeRleColumn(col, expectedLen, label);
  }
  if (col.enc === "delta") {
    return decodeDeltaColumn(col, expectedLen, label);
  }
  if (col.enc === "dict") {
    return decodeDictColumn(col, expectedLen, label);
  }
  if ((col.enc === "raw") && Array.isArray(col.vals) && (col.vals.length === expectedLen)) {
    return Effect.succeed([...(col.vals)]);
  }
  return Effect.fail(corruptBlockError(label, "unsupported column encoding"));
};

const transposeEncodeColumns = (rows: readonly (readonly unknown[])[], arity: number): EncodedColumn[] => {
  const cols = [] as EncodedColumn[];
  for (let c = 0; c < arity; c += 1) {
    {
      const colVals = [] as unknown[];
      for (const row of rows) {
        colVals.push(row[c]);
      }
      cols.push(encodeColumn(colVals));
    }
  }
  return cols;
};

const parseSpineRowExact = (raw: string): ParsedSpineRow | undefined => {
  try {
    {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if ((parsed === null) || ((typeof parsed) !== "object") || Array.isArray(parsed)) {
        return undefined;
      }
      const k = parsed["k"];
      const t = parsed["t"];
      const w = parsed["w"];
      if (((typeof k) !== "string") || !(Array.isArray(t)) || ((typeof w) !== "number")) {
        return undefined;
      }
      if (JSON.stringify({ k, t, w }) !== raw) {
        return undefined;
      }
      return { k, t, w };
    }
  } catch (_err) {
    return undefined;
  }
};

const tryBuildSpinePayload = (entries: readonly ProllyEntry[], kp: string, ks: readonly string[]): SpineColumnarPayload | undefined => {
  const rows = [] as ParsedSpineRow[];
  let arity = -1;
  let kSame = true;
  for (const entry of entries) {
    {
      const row = parseSpineRowExact(entry.value);
      if (row === undefined) {
        return undefined;
      }
      if (arity === -1) {
        arity = row.t.length;
      }
      if (row.t.length !== arity) {
        return undefined;
      }
      if (row.k !== entry.key) {
        kSame = false;
      }
      rows.push(row);
    }
  }
  const cols = transposeEncodeColumns(rows.map(((r) => r.t)), Math.max(0, arity));
  const wCol = encodeColumn(rows.map(((r) => r.w)));
  return { cols, kp, ks, "mode": "spine", "n": entries.length, ...((kSame ? {  } : { "rk": encodeColumn(rows.map(((r) => r.k))) })), "v": COLUMNAR_BLOCK_VERSION as 2, "w": wCol };
};

const parseFactRowExact = (raw: string): readonly unknown[] | undefined => {
  try {
    {
      const parsed = JSON.parse(raw);
      if (!(Array.isArray(parsed)) || (parsed.length === 0)) {
        return undefined;
      }
      if (JSON.stringify(parsed) !== raw) {
        return undefined;
      }
      return parsed as readonly unknown[];
    }
  } catch (_err) {
    return undefined;
  }
};

const tryBuildFactPayload = (entries: readonly ProllyEntry[], kp: string, ks: readonly string[]): FactColumnarPayload | undefined => {
  const rows = [] as (readonly unknown[])[];
  let arity = -1;
  for (const entry of entries) {
    {
      const row = parseFactRowExact(entry.value);
      if (row === undefined) {
        return undefined;
      }
      if (arity === -1) {
        arity = row.length;
      }
      if (row.length !== arity) {
        return undefined;
      }
      rows.push(row);
    }
  }
  const cols = transposeEncodeColumns(rows, Math.max(0, arity));
  return { cols, kp, ks, "mode": "fact", "n": entries.length, "v": COLUMNAR_BLOCK_VERSION as 2 };
};

const buildColumnarPayload = (entries: readonly ProllyEntry[]): ColumnarLeafPayload => {
  const keys = entries.map(((e) => e.key));
  const kp = extractCommonPrefix(keys);
  const ks = kp.length === 0 ? keys : keys.map(((k) => k.slice(kp.length)));
  const spinePayload = tryBuildSpinePayload(entries, kp, ks);
  if (spinePayload !== undefined) {
    return spinePayload;
  }
  const factPayload = tryBuildFactPayload(entries, kp, ks);
  if (factPayload !== undefined) {
    return factPayload;
  }
  return { kp, ks, "mode": "kv", "n": entries.length, "v": COLUMNAR_BLOCK_VERSION as 2, "vals": encodeColumn(entries.map(((e) => e.value))) };
};

const decodeColumnMatrix = (cols: readonly EncodedColumn[], n: number, label: string): Effect.Effect<unknown[][], LogicError> =>
  Effect.gen(function* () {
  if (!(Array.isArray(cols))) {
    return yield* Effect.fail(corruptBlockError(label, "invalid column array"));
  }
  const decoded = [] as unknown[][];
  for (const col of cols) {
    decoded.push((yield* decodeColumn(col, n, label)));
  }
  return decoded;
});

const decodeSpinePayload = (payload: SpineColumnarPayload, keys: readonly string[], label: string): Effect.Effect<ProllyEntry[], LogicError> =>
  Effect.gen(function* () {
  const n = payload.n;
  const cols = yield* decodeColumnMatrix(payload.cols, n, label);
  const weights = yield* decodeColumn(payload.w, n, label);
  const rowKeys = payload.rk === undefined ? keys : (yield* decodeColumn(payload.rk, n, label));
  const entries = [] as ProllyEntry[];
  for (let i = 0; i < n; i += 1) {
    {
      const tuple = [] as unknown[];
      for (const col of cols) {
        tuple.push(col[i]);
      }
      const rk = rowKeys[i];
      const w = weights[i];
      if (((typeof rk) !== "string") || ((typeof w) !== "number")) {
        return yield* Effect.fail(corruptBlockError(label, "invalid spine row"));
      }
      entries.push({ "key": keys[i] ?? "", "value": JSON.stringify({ "k": rk, "t": tuple, w }) });
    }
  }
  return entries;
});

const decodeFactPayload = (payload: FactColumnarPayload, keys: readonly string[], label: string): Effect.Effect<ProllyEntry[], LogicError> =>
  Effect.gen(function* () {
  const n = payload.n;
  const cols = yield* decodeColumnMatrix(payload.cols, n, label);
  const entries = [] as ProllyEntry[];
  for (let i = 0; i < n; i += 1) {
    {
      const row = [] as unknown[];
      for (const col of cols) {
        row.push(col[i]);
      }
      entries.push({ "key": keys[i] ?? "", "value": JSON.stringify(row) });
    }
  }
  return entries;
});

const decodeKvPayload = (payload: KvColumnarPayload, keys: readonly string[], label: string): Effect.Effect<ProllyEntry[], LogicError> =>
  Effect.gen(function* () {
  const vals = yield* decodeColumn(payload.vals, payload.n, label);
  const entries = [] as ProllyEntry[];
  for (let i = 0; i < payload.n; i += 1) {
    {
      const val = vals[i];
      if ((typeof val) !== "string") {
        return yield* Effect.fail(corruptBlockError(label, "non-string kv value"));
      }
      entries.push({ "key": keys[i] ?? "", "value": val });
    }
  }
  return entries;
});

const isValidColumnarHeader = (payload: ColumnarLeafPayload): boolean =>
  (payload !== null) && ((typeof payload) === "object") && (payload.v === COLUMNAR_BLOCK_VERSION) && ((typeof payload.n) === "number") && Number.isInteger(payload.n) && (payload.n >= 0) && ((typeof payload.kp) === "string") && Array.isArray(payload.ks) && (payload.ks.length === payload.n);

const decodeColumnarPayload = (payload: ColumnarLeafPayload, label: string): Effect.Effect<ProllyLeafNode, LogicError> =>
  Effect.gen(function* () {
  if (!(isValidColumnarHeader(payload))) {
    return yield* Effect.fail(corruptBlockError(label, "invalid v2 header"));
  }
  const keys = [] as string[];
  for (const suffix of payload.ks) {
    {
      if ((typeof suffix) !== "string") {
        return yield* Effect.fail(corruptBlockError(label, "non-string key suffix"));
      }
      keys.push(`${payload.kp}${suffix}`);
    }
  }
  if (payload.mode === "spine") {
    return { "entries": yield* decodeSpinePayload(payload, keys, label), "kind": "leaf" };
  }
  if (payload.mode === "fact") {
    return { "entries": yield* decodeFactPayload(payload, keys, label), "kind": "leaf" };
  }
  if (payload.mode === "kv") {
    return { "entries": yield* decodeKvPayload(payload, keys, label), "kind": "leaf" };
  }
  return yield* Effect.fail(corruptBlockError(label, "unknown payload mode"));
});

const frameV2Block = (payloadBytes: Uint8Array, compressed: boolean): Effect.Effect<Uint8Array, LogicError> =>
  Effect.gen(function* () {
  const digest = yield* sha256Raw(payloadBytes, "v2 block encode");
  const out = new Uint8Array((LCB2_HEADER_BYTES + payloadBytes.byteLength));
  out[0] = LCB2_MAGIC_0;
  out[1] = LCB2_MAGIC_1;
  out[2] = LCB2_MAGIC_2;
  out[3] = LCB2_MAGIC_3;
  out[4] = COLUMNAR_BLOCK_VERSION;
  out[5] = compressed ? 1 : 0;
  out.set(digest, 6);
  out.set(payloadBytes, LCB2_HEADER_BYTES);
  return out;
});

/** Encodes a `ProllyNode` using version-2 column-transposed dictionary/RLE/delta + deflate-raw framing when it is a leaf meeting the row threshold (`>= 64` default) and strictly smaller than v1 UTF-8 JSON; otherwise returns v1 UTF-8 JSON bytes. */
export const encodeProllyBlock = (node: ProllyNode, options: ColumnarBlockCodecOptions = {  }): Effect.Effect<Uint8Array, LogicError> =>
  Effect.gen(function* () {
  const rawBytes = codecEncoder.encode(JSON.stringify(node));
  const minRows = clampColumnarRowThreshold((options.minRows ?? DEFAULT_COLUMNAR_ROW_THRESHOLD));
  if ((node.kind !== "leaf") || !(shouldUseColumnarBlock(node.entries.length, minRows))) {
    return rawBytes;
  }
  const columnarBytes = codecEncoder.encode(JSON.stringify(buildColumnarPayload(node.entries)));
  let payloadBytes = columnarBytes as Uint8Array;
  let compressed = false;
  if (options.deflate !== false) {
    {
      const deflated = yield* deflateRawBytes(columnarBytes);
      if ((deflated !== undefined) && shouldAcceptCompressedBytes(deflated.byteLength, columnarBytes.byteLength)) {
        {
          payloadBytes = deflated;
          compressed = true;
        }
      }
    }
  }
  const framed = yield* frameV2Block(payloadBytes, compressed);
  return shouldAcceptCompressedBytes(framed.byteLength, rawBytes.byteLength) ? framed : rawBytes;
});

const decodeV2Block = (bytes: Uint8Array, label: string): Effect.Effect<ProllyNode, LogicError> =>
  Effect.gen(function* () {
  const compFlag = bytes[5];
  if ((compFlag !== 0) && (compFlag !== 1)) {
    return yield* Effect.fail(corruptBlockError(label, "invalid v2 flag"));
  }
  const payload = bytes.subarray(LCB2_HEADER_BYTES);
  const actualDigest = yield* sha256Raw(payload, label);
  if (!(digestsMatch(bytes, actualDigest))) {
    return yield* Effect.fail(corruptBlockError(label, "v2 SHA-256 mismatch"));
  }
  const jsonBytes = compFlag === 1 ? (yield* inflateRawBytes(payload, label)) : payload;
  const parsed = yield* Effect.try({ "catch": (err) => corruptBlockError(label, errorMessage(err)), "try": () => JSON.parse(codecDecoder.decode(jsonBytes)) as ColumnarLeafPayload });
  return yield* decodeColumnarPayload(parsed, label);
});

/** Decodes either a version-2 LCB2 columnar compressed block (verifying its embedded SHA-256 payload digest before inflation) or a legacy version-1 UTF-8 JSON Prolly block. */
export const decodeProllyBlock = (bytes: Uint8Array, label = "Prolly block"): Effect.Effect<ProllyNode, LogicError> => {
  if (isColumnarBlockV2(bytes)) {
    return decodeV2Block(bytes, label);
  }
  if (hasLcbPrefix(bytes)) {
    return Effect.fail(corruptBlockError(label, "corrupt LCB header"));
  }
  return Effect.try({ "catch": (err) => corruptBlockError(label, errorMessage(err)), "try": () => JSON.parse(codecDecoder.decode(bytes)) as ProllyNode });
};

/** Creates a `BlockCodec` instance with custom columnar threshold or deflate settings while retaining full v1/v2 decode compatibility. */
export const createColumnarBlockCodec = (options: ColumnarBlockCodecOptions = {  }): BlockCodec =>
  ({ "decode": decodeProllyBlock, "encode": (node) => encodeProllyBlock(node, options) });

/** Default version-tagged columnar dictionary/RLE/delta + deflate-raw codec (`minRows = 64`, `deflate = true`) with automatic v1 row-JSON fallback and decoding. */
export const columnarBlockCodec: BlockCodec = createColumnarBlockCodec();

/** Legacy v1 UTF-8 JSON encoder that still decodes both v1 and v2 blocks for backward-compatibility testing and opt-out stores. */
export const v1BlockCodec: BlockCodec = { "decode": decodeProllyBlock, "encode": (node) => Effect.sync((() => codecEncoder.encode(JSON.stringify(node)))) };
