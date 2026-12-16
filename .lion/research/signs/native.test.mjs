import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checksProof } from "../../../packages/core/src/logic/certificate.ts";
import {
  interval,
  mixed,
  ordinary,
  reduced,
  split,
  splitCertificate,
  weighted,
} from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const small = between(-50, 50);
const scale = between(1, 19);
const relation = Schema.Literals(["=", ">=", ">"]);
const type = Schema.Literals(["integer", "real"]);
const holds = (op, value) =>
  op === "=" ? value === 0 : op === ">" ? value > 0 : value >= 0;

it.prop(
  "strictness needs a nonzero coefficient and an inequality cannot be subtracted",
  { r: relation, s: relation, a: small, b: small, c: small, d: small },
  ({ r, s, a, b, c, d }) => {
    const z = weighted(r, s, a, b, c, d);
    const reverse = weighted(s, r, b, a, d, c);
    expect(z.actual).toBe(reverse.actual);
    const bad = (a < 0 && r !== "=") || (b < 0 && s !== "=");
    expect(z.allowed).toBe(!bad);
    const boundary = a * c + b * d;
    const strict = (r === ">" && a > 0) || (s === ">" && b > 0);
    const equality = (r === "=" || a === 0) && (s === "=" || b === 0);
    const refuted = equality
      ? boundary !== 0
      : strict
        ? boundary <= 0
        : boundary < 0;
    expect(z.actual).toBe(!bad && refuted);
    const invalid = structuredClone(z.cert);
    invalid.steps[0].from[0][0] = 2;
    expect(checksProof(invalid)).toBe(false);
  },
  options
);

it.prop(
  "integer line reduction preserves every tested assignment and detects an impossible residue",
  { r: relation, g: scale, c: small, x: small, y: small },
  ({ r, g, c, x, y }) => {
    const result = reduced(r, g, c);
    const expected = holds(r, 2 * g * x - 3 * g * y + c);
    expect(result === null).toBe(r === "=" && c % g !== 0);
    expect(
      result !== null &&
        holds(
          result.relation,
          result.sum.x * x + result.sum.y * y + result.constant
        )
    ).toBe(expected);
  },
  options
);

it.prop(
  "cancelling the real component permits an integer cut only when the remaining variable is integral",
  { x: type, y: type, k: small },
  ({ x, y, k }) => {
    const v = mixed(x, y, k);
    // Enumerate the half-grid inside the forced interval. Endpoints with
    // y=0 suffice here because either sign of y can only make it narrower.
    const candidates = [k, k + 0.5, k + 1].filter(
      (xv) => x === "real" || Number.isInteger(xv)
    );
    const possible = candidates.some((xv) => xv > k && 2 * xv <= 2 * k + 1);
    expect(v.satisfiable).toBe(possible);
    expect(v.verified).toBe(!possible);
    expect(v.generated).toBe(possible ? null : "linear");
  },
  options
);

it.prop(
  "a concrete comparison, its reversed rule and the denied comparison give matching proof judgments",
  { a: small, b: small, i: between(0, 5) },
  ({ a, b, i }) => {
    const ops = ["=", "!=", "<", "<=", ">", ">="];
    const answer = ordinary(ops[i], a, b);
    expect(ordinary(ops[[0, 1, 4, 5, 2, 3][i]], b, a)).toBe(answer);
    expect(ordinary(ops[[1, 0, 5, 4, 3, 2][i]], a, b)).toBe(!answer);
  },
  options
);

const gaps = new Map();
it.prop(
  "changing an empty open integer interval into a real one yields a witness and defeats replay",
  { k: small },
  ({ k }) => {
    if (!gaps.has(k)) {
      gaps.set(k, interval(k));
    }
    const { witness, steps } = gaps.get(k);
    expect(witness).toBeGreaterThan(k);
    expect(witness).toBeLessThan(k + 1);
    expect(steps).toBeGreaterThan(0);
  },
  options
);

// Preserve an observed failure of sort inheritance as a counterexample.
// A real-valued y = p/g solves the unchanged parent equation for every p.
it.prop(
  "a changed low-branch sort can make the public verifier accept a satisfiable root",
  { k: small, g: scale, p: small },
  ({ k, g, p }) => {
    const { witness, same, integer, mismatch } = split(k, g, p);
    const [n, d] = witness.y;
    expect(d).toBeGreaterThan(0);
    expect(witness.x).toBe(k);
    expect(g * n).toBe(p * d);
    expect(same).toBe(false);
    expect(integer).toBe(!Number.isInteger(p / g));
    expect(mismatch).toBe(integer);
    const childOnly = splitCertificate(k, g, p, "real", "integer");
    childOnly.low.sorts.y = "real";
    expect(childOnly).toEqual(splitCertificate(k, g, p));
    expect(checksProof(childOnly)).toBe(false);
  },
  options
);
