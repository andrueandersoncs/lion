// Generated from specs/wire-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified JSON wire-codec tag classification, escaping bijection, and arbitrary-precision rational-pair validation kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isWireTaggedKeys agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] wrapWireRecord agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] wrapWireRecord + classifyWireKeys bijection: tagged user objects wrap to escaped while plain objects stay plain (proved: true, proof/valid?: true)
 * - [prove] isValidIntegerText accepts valid decimal integers and rejects empty, sign-only, decimal, and non-digit strings (proved: true, proof/valid?: true)
 * - [prove] validateRationalPair enforces digit budget for all maxDigits >= 2 and rejects zero denominators or malformed pairs (proved: true, proof/valid?: true)
 * - [prove] wire record wrap/unwrap round-trip bijection holds across plain and all reserved $lion/* tags including $lion/dag (proved: true, proof/valid?: true)
 * - [prove] validateDagReference enforces strict forward-only acyclicity (0 <= ref < currentIndex) for all integers (proved: true, proof/valid?: true)
 * - [prove] validateDagBudget blocks every node or depth overflow while accepting all in-budget counts (proved: true, proof/valid?: true)
 */

export type WireRecordKind = "dag" | "escaped" | "plain" | "rational" | "scalarset";

export type RationalPairStatus = "bad-pair" | "ok" | "too-many-digits" | "zero-denominator";

export type DagBudgetStatus = "depth-exceeded" | "nodes-exceeded" | "ok";

/** Wire envelope tag for lossless exact rational values. */
export const RATIONAL_TAG: string = "$lion/rational";

/** Wire envelope tag for escaping user objects that collide with wire tags. */
export const ESCAPED_TAG: string = "$lion/escaped";

/** Wire envelope tag for lossless scalarset atom values. */
export const SCALARSET_TAG: string = "$lion/scalarset";

/** Wire envelope tag for opt-in acyclic DAG value-repository JSON compression. */
export const DAG_TAG: string = "$lion/dag";

/** Default expansion node budget blocking billion-laughs exponential DAG blowup during decoding. */
export const DEFAULT_DAG_MAX_EXPANDED_NODES: number = 1_000_000;

/** Default maximum DAG nesting depth enforced during decoding. */
export const DEFAULT_DAG_MAX_DEPTH: number = 256;

const WIRE_DIGITS: string = "0123456789";

const WIRE_NONZERO: string = "123456789";

/** Classifies a JSON object's own keys as a wire rational tag, escaped user record, or plain record. */
export const classifyWireKeys = (keys: readonly string[]): WireRecordKind => {
  if ((keys).length !== 1) {
    return (("plain") as unknown as WireRecordKind);
  }
  if (((keys).at(0) ?? "") === RATIONAL_TAG) {
    return (("rational") as unknown as WireRecordKind);
  }
  if (((keys).at(0) ?? "") === ESCAPED_TAG) {
    return (("escaped") as unknown as WireRecordKind);
  }
  if (((keys).at(0) ?? "") === SCALARSET_TAG) {
    return (("scalarset") as unknown as WireRecordKind);
  }
  if (((keys).at(0) ?? "") === DAG_TAG) {
    return (("dag") as unknown as WireRecordKind);
  }
  return (("plain") as unknown as WireRecordKind);
};

/** Whether a JSON object's keys collide with a single-key Lion wire tag and must be escaped. */
export const isWireTaggedKeys = (keys: readonly string[]): boolean =>
  classifyWireKeys(keys) !== "plain";

/** Escapes an encoded record iff its sole key collides with a Lion wire tag. */
export const wrapWireRecord = (rec: Record<string, unknown>): Record<string, unknown> =>
  isWireTaggedKeys((Object.keys(rec) as unknown as readonly string[])) ? { ...(({  } as unknown as Record<string, unknown>)), [(ESCAPED_TAG as unknown as string)]: rec } : rec;

/** Inverse of `wrapWireRecord`: unwraps an `$lion/escaped` envelope or returns plain records unchanged. */
export const unwrapWireRecord = (rec: Record<string, unknown>): unknown =>
  classifyWireKeys((Object.keys(rec) as unknown as readonly string[])) === "escaped" ? (rec)[(ESCAPED_TAG as unknown as string)] : rec;

/** Enforces strict forward-only acyclicity for DAG value-repository references (`0 <= ref < currentIndex` and integer). */
export const validateDagReference = (ref: number, currentIndex: number): boolean =>
  Number.isInteger(ref) && (ref >= 0) && (ref < currentIndex);

/** Checks expanded node count and nesting depth against decoding budgets to block billion-laughs exponential DAG blowup. */
export const validateDagBudget = (expandedNodes: number, maxExpandedNodes: number, depth: number, maxDepth: number): DagBudgetStatus => {
  if (expandedNodes > maxExpandedNodes) {
    return (("nodes-exceeded") as unknown as DagBudgetStatus);
  }
  if (depth > maxDepth) {
    return (("depth-exceeded") as unknown as DagBudgetStatus);
  }
  return (("ok") as unknown as DagBudgetStatus);
};

/** Pure Lion decimal integer string validator (`^-?\d+$`). */
export const isValidIntegerText = (text: unknown): text is string => {
  if (!((typeof (text) === "string"))) {
    return false;
  }
  const digits = ((text as unknown as string)).startsWith("-") ? ((text as unknown as string)).slice(1) : text;
  return (((digits as unknown as string)).length > 0) && (Array.from((digits as unknown as string))).every(((ch: unknown) => ((WIRE_DIGITS as unknown as string)).includes((ch as unknown as string))));
};

/** Whether a valid decimal integer string represents zero (e.g. "0", "-0", "00"). */
const isZeroIntText = (text: unknown): boolean =>
  !((Array.from((text as unknown as string))).some(((ch: unknown) => ((WIRE_NONZERO as unknown as string)).includes((ch as unknown as string)))));

/** Validates a wire `[nText, dText]` rational pair against integer syntax, digit budget, and nonzero denominator. */
export const validateRationalPair = (pair: unknown, maxDigits: number): RationalPairStatus => {
  if (!(Array.isArray(pair)) || (((pair as unknown as readonly unknown[])).length !== 2)) {
    return (("bad-pair") as unknown as RationalPairStatus);
  }
  const nText = ((pair as unknown as readonly unknown[])).at(0) ?? null;
  const dText = ((pair as unknown as readonly unknown[])).at(1) ?? null;
  if (!((isValidIntegerText(nText) && isValidIntegerText(dText)))) {
    return (("bad-pair") as unknown as RationalPairStatus);
  }
  if ((((nText as unknown as string)).length > ((maxDigits + 1) as unknown as number)) || (((dText as unknown as string)).length > ((maxDigits + 1) as unknown as number))) {
    return (("too-many-digits") as unknown as RationalPairStatus);
  }
  if (isZeroIntText(dText)) {
    return (("zero-denominator") as unknown as RationalPairStatus);
  }
  return (("ok") as unknown as RationalPairStatus);
};
