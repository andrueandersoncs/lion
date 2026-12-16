import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { client } from "./client.mjs";
import { compare, encode, periods, refine } from "./future.mjs";
import { expand } from "./source.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const mask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }));
const word = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 65_535 })
);
const table = (a, b) =>
  Array.from({ length: 16 }, (_, i) => ((a >> i) & 1) + 2 * ((b >> i) & 1));
it.prop(
  "an arbitrary update history is represented by a single change on minimal memory",
  { a: word, b: word, x: mask, y: mask, u: mask, v: mask },
  ({ a, b, x, y, u, v }) => {
    const outputs = table(a, b);
    const observed = outputs.map((_, i) =>
      JSON.stringify(outputs.map((__, j) => outputs[i ^ j]))
    );
    const { code, read } = encode(outputs);
    const original = observed[x] === observed[y];
    expect(code(x) === code(y)).toBe(original);
    const { ids } = refine(outputs);
    expect(ids[x] === ids[y]).toBe(original);
    expect(periods(outputs).stable.includes(x ^ y)).toBe(original);
    expect(read[code(x) ^ code(y) ^ code(u) ^ code(v)]).toBe(
      outputs[x ^ y ^ u ^ v]
    );
    expect(compare(["a", "b", "c", "d"], outputs).future).toBe(
      new Set(observed).size
    );
  },
  options
);
it.prop(
  "coordinated changes can cancel even when each is visible in isolation",
  { a: mask, b: mask },
  ({ a, b }) => {
    const parity = (x) => x.toString(2).split("1").length % 2;
    const xs = table(a, b).map((_, i) => parity(i & a));
    const { bits, invisible } = compare(["a", "b", "c", "d"], xs);
    expect(bits).toBe(Number(a !== 0));
    expect(invisible.length).toBe(4 - (a.toString(2).split("1").length - 1));
    const change = a & b;
    expect(encode(xs).code(change) === 0).toBe(parity(change) === parity(0));
  },
  options
);
it.prop(
  "whole-program sharing expands in each scope, under quote and inactive code, without aliasing",
  {
    b: Schema.Boolean,
    nested: Schema.Boolean,
    shared: Schema.Boolean,
    delayed: Schema.Boolean,
    inactive: Schema.Boolean,
    x: mask,
    y: mask,
  },
  (c) => {
    const { x, y } = c;
    const p = expand(client({ ...c, left: [[x, y]], right: [[x, y]] }));
    const body = p.at(-1).preview[2];
    expect(body.truth).toEqual(body.rows[1]);
    expect(body.truth).not.toBe(body.rows[1]);
    expect(body.values[2]).not.toBe(body.rows[1]);
    expect(body.grant).toEqual(p.at(-1).before[2][1]);
    expect(body.grant).not.toBe(p.at(-1).before[2][1]);
    const r = evalLionSync(p);
    expect(r.preview.values).toEqual(c.shared ? [x] : [x, x]);
    expect(r.preview.valid).toBe(!c.delayed);
    expect(r.preview.rows).toEqual([{ x }]);
    expect(expand([[], p])).toEqual(p);
    expect(() =>
      expand([
        [
          ["x", x],
          ["x", y],
        ],
        "x",
      ])
    ).toThrow("Invalid source binder");
  },
  options
);
it.prop(
  "a bare goal needs an observation to read its truth",
  { b: Schema.Boolean, x: mask },
  ({ b, x }) => {
    const base = [
      "begin",
      ["relation", "has", ["i"]],
      ["fact", ["has", x + 1], ...(b ? [["has", x]] : [])],
    ];
    const g = ["has", x];
    expect(typeof evalLionSync([...base, g])).toBe("object");
    expect(evalLionSync([...base, { answer: g }])).toEqual({ answer: b });
    expect(evalLionSync([...base, ["query", g]])).toEqual(b ? [{}] : []);
  },
  options
);
