// Generated from specs/wire-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified JSON wire-codec tag classification, escaping bijection, and arbitrary-precision rational-pair validation kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] wrapWireRecord + classifyWireKeys bijection: tagged user objects wrap to escaped while plain objects stay plain (proved: true, proof/valid?: true)
 * - [prove] isValidIntegerText accepts valid decimal integers and rejects empty, sign-only, decimal, and non-digit strings (proved: true, proof/valid?: true)
 * - [prove] validateRationalPair enforces digit budget for all maxDigits >= 2 and rejects zero denominators or malformed pairs (proved: true, proof/valid?: true)
 */

export type WireRecordKind = "escaped" | "plain" | "rational";

export type RationalPairStatus =
  | "bad-pair"
  | "ok"
  | "too-many-digits"
  | "zero-denominator";

/** Wire envelope tag for lossless exact rational values. */
export const RATIONAL_TAG: string = "$lion/rational";

/** Wire envelope tag for escaping user objects that collide with wire tags. */
export const ESCAPED_TAG: string = "$lion/escaped";

const WIRE_DIGITS: string = "0123456789";

const WIRE_NONZERO: string = "123456789";

/** Classifies a JSON object's own keys as a wire rational tag, escaped user record, or plain record. */
export const classifyWireKeys = (keys: readonly string[]): WireRecordKind => {
  if ((keys as unknown as readonly unknown[]).length !== 1) {
    return "plain" as unknown as WireRecordKind;
  }
  if (((keys as unknown as readonly unknown[]).at(0) ?? "") === RATIONAL_TAG) {
    return "rational" as unknown as WireRecordKind;
  }
  if (((keys as unknown as readonly unknown[]).at(0) ?? "") === ESCAPED_TAG) {
    return "escaped" as unknown as WireRecordKind;
  }
  return "plain" as unknown as WireRecordKind;
};

/** Whether a JSON object's keys collide with a single-key Lion wire tag and must be escaped. */
export const isWireTaggedKeys = (keys: readonly string[]): boolean =>
  (classifyWireKeys(keys) !== "plain") as unknown as boolean;

/** Escapes an encoded record iff its sole key collides with a Lion wire tag. */
export const wrapWireRecord = (
  rec: Record<string, unknown>
): Record<string, unknown> =>
  (isWireTaggedKeys(Object.keys(rec as unknown as Record<string, unknown>))
    ? {
        ...({} as unknown as Record<string, unknown>),
        [ESCAPED_TAG as unknown as string]: rec,
      }
    : rec) as unknown as Record<string, unknown>;

/** Pure Lion decimal integer string validator (`^-?\d+$`). */
export const isValidIntegerText = (text: unknown): text is string => {
  if (!(typeof text === "string")) {
    return false;
  }
  const digits = (text as unknown as string).startsWith("-")
    ? (text as unknown as string).slice(1)
    : text;
  return (
    (digits as unknown as string).length > 0 &&
    Array.from(digits as unknown as string).every((ch: unknown) =>
      (WIRE_DIGITS as unknown as string).includes(ch as unknown as string)
    )
  );
};

/** Whether a valid decimal integer string represents zero (e.g. "0", "-0", "00"). */
const isZeroIntText = (text: unknown): boolean =>
  !Array.from(text as unknown as string).some((ch: unknown) =>
    (WIRE_NONZERO as unknown as string).includes(ch as unknown as string)
  ) as unknown as boolean;

/** Validates a wire `[nText, dText]` rational pair against integer syntax, digit budget, and nonzero denominator. */
export const validateRationalPair = (
  pair: unknown,
  maxDigits: number
): RationalPairStatus => {
  if (
    !Array.isArray(pair) ||
    (pair as unknown as readonly unknown[]).length !== 2
  ) {
    return "bad-pair" as unknown as RationalPairStatus;
  }
  const nText = (pair as unknown as readonly unknown[]).at(0) ?? null;
  const dText = (pair as unknown as readonly unknown[]).at(1) ?? null;
  if (!(isValidIntegerText(nText) && isValidIntegerText(dText))) {
    return "bad-pair" as unknown as RationalPairStatus;
  }
  if (
    (nText as unknown as string).length >
      (((maxDigits as unknown as number) + 1) as unknown as number) ||
    (dText as unknown as string).length >
      (((maxDigits as unknown as number) + 1) as unknown as number)
  ) {
    return "too-many-digits" as unknown as RationalPairStatus;
  }
  if (isZeroIntText(dText)) {
    return "zero-denominator" as unknown as RationalPairStatus;
  }
  return "ok" as unknown as RationalPairStatus;
};
