/**
 * Exact arbitrary-precision rationals (Q) corresponding to `CanonicalData.QRat`.
 * Always normalized: `den > 0n` and `gcd(|num|, den) === 1n`. Zero IEEE-754 drift.
 */

export interface Rational {
  readonly den: bigint;
  readonly num: bigint;
}

const absBigInt = (n: bigint): bigint => (n < 0n ? -n : n);

export const gcdBigInt = (a: bigint, b: bigint): bigint => {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
};

export const rat = (
  num: bigint | number,
  den: bigint | number = 1n
): Rational => {
  const n0 = typeof num === "bigint" ? num : BigInt(Math.trunc(num));
  const d0 = typeof den === "bigint" ? den : BigInt(Math.trunc(den));
  if (typeof num === "number" && !Number.isInteger(num)) {
    throw new RangeError(`Non-integer numerator: ${num}`);
  }
  if (typeof den === "number" && !Number.isInteger(den)) {
    throw new RangeError(`Non-integer denominator: ${den}`);
  }
  if (d0 === 0n) {
    throw new RangeError("Division by zero in Rational");
  }
  if (n0 === 0n) {
    return RAT_ZERO;
  }
  const sign = d0 < 0n ? -1n : 1n;
  const n = n0 * sign;
  const d = absBigInt(d0);
  const g = gcdBigInt(n, d);
  return { num: n / g, den: d / g };
};

export const RAT_ZERO: Rational = Object.freeze({ num: 0n, den: 1n });
export const RAT_ONE: Rational = Object.freeze({ num: 1n, den: 1n });
export const RAT_NEG_ONE: Rational = Object.freeze({ num: -1n, den: 1n });

/** Parse exact integer, decimal ("1.25"), scientific ("1e-7"), or fraction ("-3/7") without float loss. */
const INT_RE = /^[+-]?\d+$/;
const FRAC_RE = /^([+-]?\d+)\/([+-]?\d+)$/;
const DEC_RE = /^([+-]?)(\d+)\.(\d+)$/;
const SCI_RE = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/;
const MAX_SCI_EXP = 2000;

export const parseRational = (text: string): Rational => {
  const s = text.trim();
  if (INT_RE.test(s)) {
    return rat(BigInt(s), 1n);
  }
  const frac = FRAC_RE.exec(s);
  if (frac?.[1] !== undefined && frac[2] !== undefined) {
    return rat(BigInt(frac[1]), BigInt(frac[2]));
  }
  const dec = DEC_RE.exec(s);
  if (dec?.[2] !== undefined && dec[3] !== undefined) {
    const sign = dec[1] === "-" ? -1n : 1n;
    const scale = 10n ** BigInt(dec[3].length);
    const whole = BigInt(dec[2]);
    const fracPart = BigInt(dec[3]);
    return rat(sign * (whole * scale + fracPart), scale);
  }
  const sci = SCI_RE.exec(s);
  if (sci?.[2] !== undefined && sci[4] !== undefined) {
    const sign = sci[1] === "-" ? -1n : 1n;
    const digits = `${sci[2]}${sci[3] ?? ""}`;
    const fracLen = sci[3]?.length ?? 0;
    const exp = Number(sci[4]) - fracLen;
    if (!Number.isSafeInteger(exp) || Math.abs(exp) > MAX_SCI_EXP) {
      throw new RangeError(`Rational exponent out of range: ${text}`);
    }
    const mantissa = sign * BigInt(digits);
    return exp >= 0
      ? rat(mantissa * 10n ** BigInt(exp), 1n)
      : rat(mantissa, 10n ** BigInt(-exp));
  }
  throw new RangeError(`Invalid rational literal: ${text}`);
};

export const ratFromNumber = (n: number): Rational => {
  if (!Number.isFinite(n)) {
    throw new RangeError(`Non-finite number cannot be a Rational: ${n}`);
  }
  if (Number.isInteger(n)) {
    return rat(BigInt(n), 1n);
  }
  return parseRational(String(n));
};

export const ratAdd = (a: Rational, b: Rational): Rational =>
  rat(a.num * b.den + b.num * a.den, a.den * b.den);

export const ratSub = (a: Rational, b: Rational): Rational =>
  rat(a.num * b.den - b.num * a.den, a.den * b.den);

export const ratNeg = (a: Rational): Rational =>
  a.num === 0n ? RAT_ZERO : { num: -a.num, den: a.den };

export const ratMul = (a: Rational, b: Rational): Rational =>
  rat(a.num * b.num, a.den * b.den);

export const ratDiv = (a: Rational, b: Rational): Rational => {
  if (b.num === 0n) {
    throw new RangeError("Division by zero in Rational");
  }
  return rat(a.num * b.den, a.den * b.num);
};

export const ratAbs = (a: Rational): Rational =>
  a.num < 0n ? { num: -a.num, den: a.den } : a;

export const ratCmp = (a: Rational, b: Rational): -1 | 0 | 1 => {
  const lhs = a.num * b.den;
  const rhs = b.num * a.den;
  if (lhs < rhs) {
    return -1;
  }
  if (lhs > rhs) {
    return 1;
  }
  return 0;
};

export const ratEq = (a: Rational, b: Rational): boolean =>
  a.num === b.num && a.den === b.den;

export const ratLe = (a: Rational, b: Rational): boolean => ratCmp(a, b) <= 0;
export const ratLt = (a: Rational, b: Rational): boolean => ratCmp(a, b) < 0;
export const ratIsInt = (a: Rational): boolean => a.den === 1n;
export const ratIsZero = (a: Rational): boolean => a.num === 0n;
export const ratIsNeg = (a: Rational): boolean => a.num < 0n;
export const ratIsPos = (a: Rational): boolean => a.num > 0n;

export const ratFloor = (a: Rational): bigint => {
  if (a.den === 1n) {
    return a.num;
  }
  const q = a.num / a.den;
  const r = a.num % a.den;
  return r < 0n ? q - 1n : q;
};

export const ratCeil = (a: Rational): bigint => {
  if (a.den === 1n) {
    return a.num;
  }
  const q = a.num / a.den;
  const r = a.num % a.den;
  return r > 0n ? q + 1n : q;
};

export const ratToString = (a: Rational): string =>
  a.den === 1n ? a.num.toString() : `${a.num.toString()}/${a.den.toString()}`;

export const ratToNumber = (a: Rational): number =>
  Number(a.num) / Number(a.den);
