import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { holds } from "../conflict/language.mjs";
import { coordinates, inputs, projects } from "./cube.mjs";
import { derive } from "./derive.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const masks = [0, 1, 2, 3, 4, 5, 6, 7];
const table = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
const bits = (xs, code) => xs.map((w) => Boolean(code & (1 << w)));
const sets = (mask) => coordinates.filter((k) => mask & (1 << k));

it.prop(
  "a combined answer can be reused precisely when each component is justified by the same reads",
  { a: table, b: table, mask: table },
  ({ a, b, mask }) => {
    const worlds = masks.filter((w) => (mask || 1) & (1 << w));
    const left = bits(worlds, a),
      right = bits(worlds, b);
    const paired = left.map((v, i) => [v, right[i]]);
    const d = derive(inputs(worlds), paired);
    for (const k of masks) {
      const global = projects(worlds, left, k) && projects(worlds, right, k);
      expect(holds(d.global, sets(k))).toBe(global);
      for (const [i, base] of worlds.entries()) {
        const local =
          projects(worlds, left, k, base) && projects(worlds, right, k, base);
        expect(holds(d.local[i], sets(k))).toBe(local);
      }
    }
    for (const part of d.global) {
      for (const k of part) {
        expect(
          holds(
            d.global,
            part.filter((i) => i !== k)
          )
        ).toBe(false);
      }
    }
  },
  options
);
it.prop(
  "tying two coordinates can hide an essential distinction from every admissible single edit",
  { flip: Schema.Boolean, x: Schema.Int },
  ({ flip, x }) => {
    const worlds = inputs([1, 2]);
    const d = derive(worlds, [
      [x, flip],
      [x, !flip],
    ]);
    expect(d.global).toEqual([[0], [1]]);
    expect(d.local).toEqual([d.global, d.global]);
    expect(
      derive(worlds, [
        [x, flip],
        [x, flip],
      ]).global
    ).toEqual([[]]);
    expect(derive([worlds[0], worlds[0]], [x, { x }]).global).toEqual([]);
  },
  options
);
it.prop(
  "deleting a world, a cell or a result cannot certify a dependency",
  { a: table, b: table },
  ({ a, b }) => {
    const worlds = inputs(masks),
      output = bits(masks, b);
    const i = a % 8;
    const missing = (xs) => Array.from(xs).toSpliced(i, 1);
    expect(() => derive(missing(worlds), output)).toThrow();
    expect(() => derive(worlds, missing(output))).toThrow();
    const incomplete = structuredClone(worlds);
    incomplete[i] = undefined;
    expect(() => derive(incomplete, output)).toThrow();
    const sparse = new Array(8);
    expect(() => derive(worlds, sparse)).toThrow();
    expect(() => derive(sparse, output)).toThrow();
    worlds[i] = new Array(3);
    expect(() => derive(worlds, output)).toThrow();
  },
  options
);
