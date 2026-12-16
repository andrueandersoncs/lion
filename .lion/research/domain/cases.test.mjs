import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { checksProof } from "../../../packages/core/src/logic/certificate.ts";
import { splitCertificate } from "../signs/native.mjs";
import { cases, observations, uniform } from "./cases.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const samples = {
  k: between(-40, 40),
  g: between(2, 15),
  tag: between(0, 127),
};
const residue = ({ tag, g }) => 1 + (tag % (g - 1));
const family = (v) => cases(v.k, v.g, residue(v));
const catalog = (v) =>
  Object.fromEntries(family(v).map(({ id, cert }) => [id, cert]));
const index = between(0, cases().length - 1);
const context = (x, y, z) =>
  Object.fromEntries(
    Object.entries({ x, y, z }).map(([key, b]) => [key, b ? "integer" : "real"])
  );
const measured = observations();

it.prop(
  "on a shifted interval a common declaration succeeds exactly when it grants every necessary integer permission",
  {
    ...samples,
    index,
    x: Schema.Boolean,
    y: Schema.Boolean,
    z: Schema.Boolean,
  },
  (v) => {
    const { id, cert, needs } = family(v)[v.index];
    const grants = context(v.x, v.y, v.z);
    const predicted =
      needs?.every((name) => grants[name] === "integer") ?? false;
    expect(checksProof(uniform(cert, grants))).toBe(predicted);
    const original = measured.find((r) => r.id === id);
    expect(checksProof(cert)).toBe(original.current);
    expect(checksProof(uniform(cert, cert.sorts))).toBe(original.root);
    expect(original.repaired).toBe(needs !== null);
  },
  options
);

it.prop(
  "a changed child or grandchild can refute a satisfiable mixed root while all ancestor sorts stay fixed",
  { ...samples, id: Schema.Literals(["signs", "innerSplit", "grandchild"]) },
  (v) => {
    const { k, g, id } = v;
    const p = k * g + residue(v);
    const proof = catalog(v)[id];
    if (id === "signs") {
      expect(proof).toEqual(splitCertificate(k, g, p, "real", "integer"));
    }
    expect(proof.sorts.y).toBe("real");
    if (id === "grandchild") {
      expect(proof.low.sorts).toEqual(proof.sorts);
    }
    const changed = id === "grandchild" ? proof.low.low : proof.low;
    expect(changed.sorts.y).toBe("integer");
    // At x=z=k and y=p/g, multiply each root equality by g. The
    // nonintegral y satisfies every premise of the alleged contradiction.
    expect(p).toBeGreaterThan(k * g);
    expect(p).toBeLessThan((k + 1) * g);
    for (const { sum, relation, constant } of proof.constraints) {
      expect(relation).toBe("=");
      const lhs = Object.entries(sum).reduce(
        (n, [name, m]) => n + m * (name === "y" ? p : k * g),
        constant * g
      );
      expect(lhs).toBe(0);
    }
    const check = (c) =>
      createSession().evalSync(["proof/valid?", ["quote", c]]);
    expect(check(proof)).toBe(true);
    expect(check({ ...proof, bound: k + 1 })).toBe(false);
    changed.sorts.y = "real";
    expect(check(proof)).toBe(false);
    expect(check(uniform(proof, context(true, true, true)))).toBe(true);
  },
  options
);

it.prop(
  "plain branches need no local declarations even though the split itself needs an integer",
  samples,
  (v) => {
    const { extra, omitted, innerSplit } = catalog(v);
    expect(extra.low.sorts.y).toBe("integer");
    expect(extra.sorts.y).toBe("real");
    for (const branch of ["low", "high"]) {
      expect(omitted[branch]).not.toHaveProperty("sorts");
      const child = innerSplit.low[branch];
      expect(child.sorts.y).toBe("real");
      expect(child.steps.every((s) => !s.tightened)).toBe(true);
      expect(checksProof(child)).toBe(true);
    }
    for (const cert of [extra, omitted]) {
      expect(checksProof(cert)).toBe(true);
      expect(checksProof({ ...cert, sorts: context(false, true, false) })).toBe(
        false
      );
      expect(checksProof(uniform(cert, context(true, false, false)))).toBe(
        true
      );
    }
    expect(checksProof(uniform(innerSplit, context(true, false, false)))).toBe(
      false
    );
  },
  options
);

it.prop(
  "a real coefficient that cancels before integer rounding carries no integer obligation",
  { ...samples, scale: between(1, 20) },
  (v) => {
    const { cancel, empty, impossible } = catalog(v);
    for (const proof of [cancel, empty]) {
      for (const edge of proof.constraints.slice(0, 2)) {
        edge.sum.y *= v.scale;
      }
      expect(checksProof(proof)).toBe(true);
      expect(checksProof(uniform(proof, {}))).toBe(proof === empty);
      proof.constraints[0].sum.y++;
      expect(checksProof(proof)).toBe(false);
    }
    expect(checksProof(uniform(impossible, context(true, true, true)))).toBe(
      false
    );
  },
  options
);

it.prop(
  "choosing either proof has two minimal contexts and survives every single deletion from the full context",
  { ...samples, z: Schema.Boolean },
  (v) => {
    const { byX, byY } = catalog(v);
    expect(byX.constraints).toEqual(byY.constraints);
    expect(byX.steps).not.toEqual(byY.steps);
    const both = (x, y) =>
      [byX, byY].map((p) => checksProof(uniform(p, context(x, y, v.z))));
    expect(both(true, true)).toEqual([true, true]);
    expect(both(false, true)).toEqual([false, true]);
    expect(both(true, false)).toEqual([true, false]);
    expect(both(false, false)).toEqual([false, false]);
  },
  options
);
