import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { run } from "./cuts.mjs";
import { game } from "./native.mjs";
import { lower, parts } from "./print.mjs";
import { evidence, questions, request } from "./questions.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const values = Schema.Literals([-1, 0, 1]);
const bit = (s, u) => (u ? s !== -1 : s === 1);
it.prop(
  "an implication consults the opposite premise and only the necessary conclusion",
  { p: values, q: values, upper: Schema.Boolean },
  ({ p, q, upper }) => {
    const log = [];
    const result = run(request(questions.implies, upper), (i, u) => {
      log.push([i, u]);
      return bit([p, q][i], u);
    });
    expect(result).toBe(bit(Math.max(-p, q), upper));
    expect(log).toEqual(
      bit(p, !upper)
        ? [
            [0, !upper],
            [1, upper],
          ]
        : [[0, !upper]]
    );
    const t = evidence(questions.implies, bit(Math.max(-p, q), false));
    const value = Math.min(p, -q);
    expect(typeof t === "string" ? t : bit(value, t.upper) ? t.yes : t.no).toBe(
      ["missing", "undecided", "held"][value + 1]
    );
  },
  options
);
it.prop(
  "a finite universal uses the same side for every body up to the first failure",
  {
    xs: Arbitrary.array(Arbitrary.schema(values), { maxLength: 20 }),
    upper: Schema.Boolean,
  },
  ({ xs, upper }) => {
    const log = [];
    const result = run(
      request(questions.forall, upper),
      () => {
        throw new Error("outside domain");
      },
      xs.map((x, k) => (i, u) => {
        log.push([k, i, u]);
        return bit(x, u);
      })
    );
    const index = xs.findIndex((s) => !bit(s, upper));
    expect(result).toBe(index < 0);
    expect(log).toEqual(
      xs
        .slice(0, index < 0 ? xs.length : index + 1)
        .map((_, i) => [i, 1, upper])
    );
  },
  options
);
it.prop(
  "asking a compound question as a value and binding it to a fresh variable reaches the direct handlers",
  { p: values, q: values, reverse: Schema.Boolean, n: Schema.Int },
  ({ p, q, n, reverse }) => {
    const nodes = [`lost${String(n)}`, `draw${String(n)}`, `won${String(n)}`];
    const base = game(nodes[1], nodes[2], nodes[0], reverse);
    const atom = (s) => ["win", nodes[s + 1]];
    const goal = ["implies", atom(p), atom(q)];
    const bound = [
      "forall",
      ["?a"],
      ["implies", ["=", "?a", nodes[p + 1]], ["win", "?a"]],
    ];
    for (const [question, s] of [
      [goal, Math.max(-p, q)],
      [bound, p],
    ]) {
      for (const upper of [false, true]) {
        const x = upper ? ["not", question] : question;
        expect(evalLionSync([...base, ["query", ["=", "?v", x]]])).toEqual([
          { v: upper ? !bit(s, true) : bit(s, false) },
        ]);
      }
    }
  },
  options
);
it.prop(
  "the compiler rejects unrecognized operations and unknown projections",
  { n: Schema.Int },
  ({ n }) => {
    const k = `unknown${String(Math.abs(n))}`;
    expect(() => request([k, 0], false)).toThrow();
    expect(() => lower(`$bounds("${k}");`, parts())).toThrow();
  },
  options
);
