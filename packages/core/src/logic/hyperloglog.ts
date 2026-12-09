// Generated from specs/hyperloglog.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Opt-in Otmar Ertl HyperLogLog (arXiv:1702.01284) join-semilattice distinct-count sketch with deterministic 64-bit SplitMix64 hashing, strictly separated from exact symbolic proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { expectsText } from "@/errors/evaluation";
import { hllMaxRank, hllMaxRegister, hllPrecisionValid } from "@/logic/hyperloglog-kernel";
import { valueKey } from "@/logic/terms";

export interface HllSketch {
  readonly kind: "hll";
  readonly p: number;
  readonly registers: readonly number[];
}

/** Default HyperLogLog precision `p = 10` (`1,024` registers, ~3.25% standard error). */
export const HLL_DEFAULT_PRECISION: number = 10;

const MASK_64: bigint = 0xffffffffffffffffn;

const FNV_OFFSET_64: bigint = 0xcbf29ce484222325n;

const FNV_PRIME_64: bigint = 0x100000001b3n;

const SPLITMIX_C1: bigint = 0xbf58476d1ce4e5b9n;

const SPLITMIX_C2: bigint = 0x94d049bb133111ebn;

/** Runtime type guard for JSON-serializable HyperLogLog sketch objects. */
export const isHllSketch = (value: unknown): value is HllSketch => {
  if ((value === null) || ((typeof value) !== "object") || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  const p = rec["p"];
  const regs = rec["registers"];
  if ((rec["kind"] !== "hll") || ((typeof p) !== "number") || !(Number.isInteger(p)) || !(hllPrecisionValid(p)) || !(Array.isArray(regs)) || ((regs).length !== (1 << p))) {
    return false;
  }
  return regs.every(((r) => ((typeof r) === "number") && Number.isInteger(r) && (r >= 0) && (r <= 64)));
};

/** Deterministic 64-bit FNV-1a + SplitMix64 hash over a Lion value's canonical `valueKey`. */
export const hash64Value = (value: unknown): bigint => {
  const text = valueKey(value);
  let h = FNV_OFFSET_64;
  for (let i = 0; i < text.length; i += 1) {
    h = h ^ BigInt(text.charCodeAt(i));
    h = (h * FNV_PRIME_64) & MASK_64;
  }
  h = ((h ^ (h >> 30n)) * SPLITMIX_C1) & MASK_64;
  h = ((h ^ (h >> 27n)) * SPLITMIX_C2) & MASK_64;
  return h ^ (h >> 31n);
};

/** Counts leading zero bits in the lowest `width` bits of unsigned 64-bit integer `x`. */
const leadingZerosInBits = (x: bigint, width: number): number => {
  let count = 0;
  let bit = width - 1;
  while (bit >= 0) {
    if (((x >> BigInt(bit)) & 1n) !== 0n) {
      return count;
    }
    count += 1;
    bit -= 1;
  }
  return width;
};

/** Creates an empty HyperLogLog sketch with `2^p` zeroed registers (`4 <= p <= 16`). */
export const hllEmpty = (p: number = HLL_DEFAULT_PRECISION): HllSketch => {
  if (!(Number.isInteger(p)) || !(hllPrecisionValid(p))) {
    throw new RangeError(expectsText("hll", "a number", p));
  }
  const m = 1 << p;
  const registers = [] as number[];
  for (let i = 0; i < m; i += 1) {
    (registers).push(0);
  }
  return { "kind": "hll", p, registers };
};

/** Immutably adds a value to a HyperLogLog sketch using deterministic 64-bit hashing. */
export const hllAdd = (sketch: HllSketch, value: unknown): HllSketch => {
  const p = sketch.p;
  const q = 64 - p;
  const h = hash64Value(value);
  const idx = Number.call(Number, (h >> BigInt(q)));
  const rank = leadingZerosInBits(h, q) + 1;
  const prev = sketch.registers[idx] as number;
  const next = hllMaxRegister(prev, rank);
  if (next === prev) {
    return sketch;
  }
  const registers = sketch.registers.slice();
  registers[idx] = next;
  return { "kind": "hll", p, registers };
};

/** Builds a HyperLogLog sketch from an array of values in one pass. */
export const hllFromValues = (values: readonly unknown[], p: number = HLL_DEFAULT_PRECISION): HllSketch => {
  if (!(Number.isInteger(p)) || !(hllPrecisionValid(p))) {
    throw new RangeError(expectsText("hll", "a number", p));
  }
  const m = 1 << p;
  const q = 64 - p;
  const registers = [] as number[];
  for (let i = 0; i < m; i += 1) {
    (registers).push(0);
  }
  for (const value of values) {
    const h = hash64Value(value);
    const idx = Number.call(Number, (h >> BigInt(q)));
    const rank = leadingZerosInBits(h, q) + 1;
    registers[idx] = hllMaxRegister((registers[idx] as number), rank);
  }
  return { "kind": "hll", p, registers };
};

/** CALM join-semilattice merge of two HyperLogLog sketches via pointwise `hllMaxRegister`. */
export const hllMerge = (a: HllSketch, b: HllSketch): HllSketch => {
  if (a.p !== b.p) {
    throw new RangeError(expectsText(hllMerge, "an object", b));
  }
  const len = (a.registers).length;
  const registers = [] as number[];
  for (let i = 0; i < len; i += 1) {
    (registers).push(hllMaxRegister((a.registers[i] as number), (b.registers[i] as number)));
  }
  return { "kind": "hll", "p": a.p, registers };
};

/** Otmar Ertl's `sigma(x)` series (arXiv:1702.01284 Section 4) for small-cardinality HyperLogLog estimation without bias tables. */
const ertlSigma = (xIn: number): number => {
  if (xIn === 1) {
    return Number.POSITIVE_INFINITY;
  }
  let x = xIn;
  let y = 1;
  let z = x;
  let zPrime = z - 1;
  while (zPrime !== z) {
    x *= x;
    zPrime = z;
    z += (x * y);
    y += y;
  }
  return z;
};

/** Otmar Ertl's `tau(x)` series (arXiv:1702.01284 Section 4) for large-cardinality HyperLogLog estimation. */
const ertlTau = (xIn: number): number => {
  if ((xIn === 0) || (xIn === 1)) {
    return 0;
  }
  let x = xIn;
  let y = 1;
  let z = 1 - x;
  let zPrime = z - 1;
  while (zPrime !== z) {
    x = Math.sqrt(x);
    zPrime = z;
    y *= 0.5;
    const d = 1 - x;
    z -= ((d * d) * y);
  }
  return z / 3;
};

/** Otmar Ertl's improved HyperLogLog cardinality estimator (arXiv:1702.01284): continuous across all cardinalities with zero empirical lookup tables. */
export const hllEstimate = (sketch: HllSketch): number => {
  const p = sketch.p;
  const m = 1 << p;
  const q = 64 - p;
  const maxRank = hllMaxRank(p);
  const c = [] as number[];
  for (let i = 0; i < maxRank + 1; i += 1) {
    (c).push(0);
  }
  for (const r of sketch.registers) {
    const clamped = r > maxRank ? maxRank : r;
    c[clamped] = (c[clamped] as number) + 1;
  }
  let z = m * ertlTau((1 - ((c[maxRank] as number) / m)));
  let k = q;
  while (k >= 1) {
    z = (z + (c[k] as number)) * 0.5;
    k -= 1;
  }
  z += (m * ertlSigma(((c[0] as number) / m)));
  if ((z === 0) || !(Number.isFinite(z))) {
    return 0;
  }
  const alphaInf = 0.5 / Math.LN2;
  const raw = ((m * m) * alphaInf) / z;
  return Math.round((raw * 100)) / 100;
};

/** One-shot opt-in Otmar Ertl HyperLogLog approximate distinct count over `values`. */
export const hllApproxCountDistinct = (values: readonly unknown[], p: number = HLL_DEFAULT_PRECISION): number =>
  hllEstimate(hllFromValues(values, p));
