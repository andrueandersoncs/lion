// Generated from specs/sos-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Sum-of-Squares (SOS) polynomial non-negativity proof-kernel checker.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isEvenSquareMonomial accepts even-multiplicity squares and rejects odd-power or degree-1 monomials (proved: true, proof/valid?: true)
 * - [prove] sosNormOp maps all 6 comparison operators soundly (proved: true, proof/valid?: true)
 * - [prove] sosConstantProvesUnsat soundness for all integer signs s (proved: true, proof/valid?: true)
 * - [prove] checkSosCertificate accepts valid positive SOS certificates and rejects zero-constant <=, negative coeffs, odd degrees, or zero denominators (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

const SOS_DIGITS: string = "0123456789";

const SOS_NONZERO_DIGITS: string = "123456789";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Whether a value is a valid signed ASCII decimal integer string. */
const isDecimalIntStr = (val: unknown): boolean => {
  if (!(typeof val === "string")) {
    return false;
  }
  const digits = (val as unknown as string).startsWith("-")
    ? (val as unknown as string).slice(1)
    : val;
  return ((digits as unknown as string).length > 0 &&
    Array.from(digits as unknown as string).every((ch: unknown) =>
      (SOS_DIGITS as unknown as string).includes(ch as unknown as string)
    )) as unknown as boolean;
};

/** Exact sign (-1, 0, or +1) of an arbitrary-precision ASCII decimal integer string. */
const decimalIntSign = (text: unknown): number => {
  const hasNonZero = Array.from(text as unknown as string).some((ch: unknown) =>
    (SOS_NONZERO_DIGITS as unknown as string).includes(ch as unknown as string)
  );
  if (!hasNonZero) {
    return 0;
  }
  if ((text as unknown as string).startsWith("-")) {
    return -1;
  }
  return 1;
};

/** Validates an exact rational [nStr, dStr] tuple (d > 0) and returns its sign (-1, 0, +1) or null if malformed. */
export const parseRatTupleSign = (tuple: unknown): number | null => {
  if (
    !Array.isArray(tuple) ||
    (tuple as unknown as readonly unknown[]).length !== 2
  ) {
    return null as unknown as number | null;
  }
  const nStr = (tuple as unknown as readonly unknown[]).at(0) ?? null;
  const dStr = (tuple as unknown as readonly unknown[]).at(1) ?? null;
  if (!(isDecimalIntStr(nStr) && isDecimalIntStr(dStr))) {
    return null as unknown as number | null;
  }
  if (decimalIntSign(dStr) !== 1) {
    return null as unknown as number | null;
  }
  return decimalIntSign(nStr) as unknown as number | null;
};

/** Whether a `*`-separated monomial key has degree >= 2 and every variable appears an even number of times. */
export const isEvenSquareMonomial = (key: string): boolean => {
  const factors = (key as unknown as string).split("*");
  if ((factors as unknown as readonly unknown[]).length < 2) {
    return false;
  }
  const counts = (factors as unknown as readonly unknown[]).reduce<unknown>(
    (acc: unknown, f: unknown) => ({
      ...(acc as unknown as Record<string, unknown>),
      [f as unknown as string]:
        (__get(acc, f as unknown as string, 0) as unknown as number) + 1,
    }),
    {}
  );
  return Object.values(counts as unknown as Record<string, unknown>).every(
    (cnt: unknown) => (cnt as unknown as number) % 2 === 0
  ) as unknown as boolean;
};

const SOS_NORM_OP_TABLE: Readonly<
  Record<string, "<" | "<=" | "=" | undefined>
> = {
  "<": "<",
  "<=": "<=",
  "=": "=",
  ">": "<",
  ">=": "<=",
};

/** Normalizes a polynomial comparison operator for sum-of-squares contradiction checking. */
export const sosNormOp = (op: string): "<" | "<=" | "=" | undefined =>
  SOS_NORM_OP_TABLE[op as unknown as string];

/** Whether a normalized SOS operator and exact constant sign (-1, 0, +1) certify algebraic impossibility. */
export const sosConstantProvesUnsat = (
  normOp: unknown,
  constSign: number
): boolean => {
  if (normOp === "<") {
    return ((constSign as unknown as number) >= 0) as unknown as boolean;
  }
  if (normOp === "<=" || normOp === "=") {
    return ((constSign as unknown as number) > 0) as unknown as boolean;
  }
  return false;
};

/** Checks that a single SOS monomial entry has an even-square key and strictly positive rational coefficient. */
const isPositiveSquareMonomial = (entry: unknown): boolean => {
  if (!isPlainObject(entry)) {
    return false;
  }
  const mKey = __get(entry, "key", null);
  const coeffSign = parseRatTupleSign(__get(entry, "coeff", null));
  return (typeof mKey === "string" &&
    isEvenSquareMonomial(mKey) &&
    coeffSign === 1) as unknown as boolean;
};

/** Trusted kernel checker for `SosCertificate` (even-power positive sum of squares). */
export const checkSosCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (__get(cert, "kind", null) !== "sos") {
    return false;
  }
  const mons = __get(cert, "monomials", null);
  const cSign = parseRatTupleSign(__get(cert, "constant", null));
  if (
    !Array.isArray(mons) ||
    (mons as unknown as readonly unknown[]).length === 0 ||
    cSign === null
  ) {
    return false;
  }
  if (
    !(mons as unknown as readonly unknown[]).every((m: unknown) =>
      isPositiveSquareMonomial(m)
    )
  ) {
    return false;
  }
  return sosConstantProvesUnsat(
    __get(cert, "op", null),
    cSign
  ) as unknown as boolean;
};
