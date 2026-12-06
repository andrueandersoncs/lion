// Generated from specs/mod-sketch.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Opt-in `sketch/*` Lion module providing Otmar Ertl HyperLogLog join-semilattice distinct-count sketches, strictly separated from exact stdlib and symbolic proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { expects, takes } from "@/errors/evaluation";
import { HLL_DEFAULT_PRECISION, hllAdd, hllApproxCountDistinct, hllEmpty, hllEstimate, hllFromValues, hllMerge, isHllSketch } from "@/logic/hyperloglog";
import { hllPrecisionValid } from "@/logic/hyperloglog-kernel";

const parsePrecision = (raw: unknown): number | undefined => {
  if (raw === undefined) {
    return HLL_DEFAULT_PRECISION;
  }
  if (((typeof raw) !== "number") || !(Number.isInteger(raw)) || !(hllPrecisionValid(raw))) {
    return undefined;
  }
  return raw;
};

const hllEmptyFn = () =>
  takes(([0, 1] as readonly [number, number]), ((p?: unknown) => {
  const parsed = parsePrecision(p);
  if (parsed === undefined) {
    return expects("sketch/hll-empty", "a number", p);
  }
  return Effect.succeed(hllEmpty(parsed));
}));

const hllAddFn = () =>
  takes(2, ((sketch: unknown, value: unknown) => {
  if (!(isHllSketch(sketch))) {
    return expects("sketch/hll-add", "an object", sketch);
  }
  return Effect.succeed(hllAdd(sketch, value));
}));

const hllFromFn = () =>
  takes(([1, 2] as readonly [number, number]), ((values: unknown, p?: unknown) => {
  if (!(Array.isArray(values))) {
    return expects("sketch/hll-from", "a list", values);
  }
  const parsed = parsePrecision(p);
  if (parsed === undefined) {
    return expects("sketch/hll-from", "a number", p);
  }
  return Effect.succeed(hllFromValues(values, parsed));
}));

const hllMergeFn = () =>
  takes(2, ((a: unknown, b: unknown) => {
  if (!(isHllSketch(a))) {
    return expects("sketch/hll-merge", "an object", a);
  }
  if (!(isHllSketch(b))) {
    return expects("sketch/hll-merge", "an object", b);
  }
  if (a.p !== b.p) {
    return expects("sketch/hll-merge", "an object", b);
  }
  return Effect.succeed(hllMerge(a, b));
}));

const hllEstimateFn = () =>
  takes(1, ((sketch: unknown) => {
  if (!(isHllSketch(sketch))) {
    return expects("sketch/hll-estimate", "an object", sketch);
  }
  return Effect.succeed(hllEstimate(sketch));
}));

const approxCountDistinct = () =>
  takes(([1, 2] as readonly [number, number]), ((values: unknown, p?: unknown) => {
  if (!(Array.isArray(values))) {
    return expects("sketch/approx-count-distinct", "a list", values);
  }
  const parsed = parsePrecision(p);
  if (parsed === undefined) {
    return expects("sketch/approx-count-distinct", "a number", p);
  }
  return Effect.succeed(hllApproxCountDistinct(values, parsed));
}));

export const module = { "approx-count-distinct": approxCountDistinct(), "hll-add": hllAddFn(), "hll-empty": hllEmptyFn(), "hll-estimate": hllEstimateFn(), "hll-from": hllFromFn(), "hll-merge": hllMergeFn(), "symbol": Symbol("sketch") };
