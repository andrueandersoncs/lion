import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { elaborate } from "./compile.mjs";
import { erase } from "./migrate.mjs";
import { recover } from "./phase.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const options = { arbitrary: { runs } };
const bits = Arbitrary.array(Arbitrary.schema(Schema.Boolean), {
  minLength: 8,
  maxLength: 8,
});
it.prop(
  "each residual is necessary, and two independent reconstructions preserve nested tests",
  { bits, early: Schema.Boolean },
  ({
    bits: [prop, call, eq, undef, propGuess, callGuess, eqGuess, undefGuess],
    early,
  }) => {
    const test = (positive, absent) =>
      ` ${positive ? "===" : "!=="} ${absent ? "undefined" : "null"}`;
    const raw = `if (x${prop ? "?." : "."}ok${call ? "?." : ""}()${test(eq, undef)}) return 0;`;
    const { text, expected } = erase(raw);
    expect(text).toBe("if (x.ok()) return 0;");
    const calls = [
      { pos: 5, op: "?", proposed: propGuess ? "?" : "" },
      { pos: 8, op: "?.", proposed: callGuess ? "?." : "" },
      { pos: 10, op: "test", proposed: early ? "" : test(eqGuess, undefGuess) },
    ];
    const sites = { f: { text, calls } };
    const given = calls.flatMap(({ pos, proposed }, i) => {
      const word = expected.get(pos) ?? "";
      return proposed === word ? [] : [[i, word]];
    });
    expect(elaborate(sites, { f: given })).toEqual({ f: raw });
    for (const [id] of given) {
      expect(
        elaborate(sites, { f: given.filter(([j]) => j !== id) }).f
      ).not.toBe(raw);
    }
    expect(() => elaborate(sites, { f: [[0, calls[0].proposed]] })).toThrow(
      /Invalid/
    );
    expect(() =>
      elaborate(sites, {
        f: [
          [0, ""],
          [0, ""],
        ],
      })
    ).toThrow(/Duplicate/);
    expect(() => elaborate(sites, { f: [[3, ""]] })).toThrow(/Unknown/);
  },
  options
);
it.prop(
  "explicit comparisons stay fixed and unavailable coordinates cannot disappear",
  {
    id: Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
    ),
    eq: Schema.Boolean,
  },
  ({ id, eq }) => {
    const first = `if (value${id}`;
    const raw = `${first + (eq ? " === null" : " !== undefined")}) return true;`;
    expect(erase(raw, new Set([first.length])).text).toEqual(raw);
    expect(erase(raw).text).toEqual(`${first}) return true;`);
    expect(() => recover("unused", { x: [[-id, ""]] })).toThrow(/Invalid site/);
  },
  options
);
