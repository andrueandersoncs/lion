// No bit operations or hyperaddition table in the comparison oracle.
import invariant from "node:assert/strict";
import {
  combineRelation,
  isFalseConstant,
  isValidMultiplier,
} from "../../../packages/core/src/logic/certificate-kernel.ts";
import {
  evaluateCmp,
  flipOp,
} from "../../../packages/core/src/logic/polynomial-ops.ts";
import { meetsSign } from "../../../packages/core/src/logic/solver.ts";
import {
  add,
  admits,
  deny,
  eq,
  flip,
  labels,
  lines,
  members,
  mul,
  needsNegation,
  orient,
  permitted,
  pos,
  sign,
  strict,
  weak,
  weighted,
} from "./law.mjs";

const domain = Array.from({ length: 8 }, (_, i) => i);
const samples = Array.from({ length: 19 }, (_, i) => i - 9);
const contains = (m, v) => m === 7 || (m !== 0 && evaluateCmp(labels[m], v));
const sum = (x, y) => x + y,
  product = (x, y) => x * y;
export function exact(a, b, op, values = samples) {
  const targets = new Set();
  for (const x of values) {
    if (!contains(a, x)) {
      continue;
    }
    for (const y of values) {
      if (contains(b, y)) {
        targets.add(Math.sign(op(x, y)));
      }
    }
  }
  return [...targets].reduce((n, i) => n + 2 ** (i + 1), 0);
}
export function grid() {
  let tests = 0,
    pairs = 0,
    signMiss = 0,
    cancellation = 0,
    responses = 0;
  const faults = new Array(8).fill(0);
  for (const a of domain) {
    for (const x of samples) {
      invariant.equal(admits(a, x), contains(a, x));
      invariant.equal(contains(flip(a), x), contains(a, -x));
      invariant.equal(contains(deny(a), x), !contains(a, x));
      invariant.equal(
        contains(orient(a), needsNegation(a) ? -x : x),
        contains(a, x)
      );
      if (lines.includes(a)) {
        invariant.equal(isFalseConstant(labels[a], BigInt(x)), !admits(a, x));
        invariant.equal(
          isValidMultiplier(labels[a], BigInt(x)),
          admits(permitted(a), x)
        );
      }
      if (lines.includes(a) || a === 5) {
        invariant.equal(meetsSign(labels[a], Math.sign(x)), contains(a, x));
      }
      if (members.includes(a) && a !== 5) {
        invariant.equal(flipOp(labels[a]), labels[flip(a)]);
      }
      tests++;
    }
    for (const b of domain) {
      for (const [op, prediction] of [
        [sum, add],
        [product, mul],
      ]) {
        const expected = exact(a, b, op);
        const received = prediction(a, b);
        invariant.equal(received, expected);
        for (const s of [-1, 0, 1]) {
          const changed = received ^ sign(s);
          invariant.notEqual(changed, expected);
          faults[received]++;
        }
        pairs++;
        if (exact(a, b, op, [-1, 0, 1]) !== expected) {
          signMiss++;
        }
      }
      if (lines.includes(a) && lines.includes(b)) {
        invariant.equal(
          combineRelation(labels[a], labels[b]),
          labels[add(a, b)]
        );
        for (const x of [-2, -1, 0, 1, 2]) {
          for (const y of [-2, -1, 0, 1, 2]) {
            const trial = () =>
              weighted([
                [a, x],
                [b, y],
              ]);
            if ((x < 0 && a !== eq) || (y < 0 && b !== eq)) {
              invariant.throws(trial, /Invalid/);
            } else {
              const left = x === 0 ? eq : a;
              const right = y === 0 ? eq : b;
              invariant.equal(trial(), exact(left, right, sum));
              if ((a === strict && x === 0) || (b === strict && y === 0)) {
                cancellation += Number(trial() !== add(a, b));
              }
            }
            responses++;
          }
        }
      }
    }
  }
  const opposite = add(pos, flip(pos));
  const shared = exact(pos, eq, (x) => x - x);
  invariant.deepEqual(
    [
      opposite,
      shared,
      weighted([
        [strict, 0],
        [weak, 1],
      ]),
    ],
    [7, 2, 6]
  );
  invariant.ok(faults.every((n) => n > 0));
  return {
    tests,
    pairs,
    faults,
    signMiss,
    cancellation,
    responses,
    opposite,
    shared,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(grid()));
}
