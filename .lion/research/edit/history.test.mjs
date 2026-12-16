import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { freeze, revisions } from "./history.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const size = Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 }));
const encode = freeze({ $whenSame: "$0 === $1", $whenDifferent: "$0 !== $1" });
it.prop(
  "only a uniform change to all uses can be paid for once",
  { n: size, index: Schema.Int, neg: Schema.Boolean },
  ({ n, index, neg }) => {
    const input = neg ? "!==" : "===",
      output = neg ? "===" : "!==";
    const body = (op, i) => `if (x${i} ${op} 0) run();`;
    const file = (mode) =>
      encode(Array.from({ length: n }, (_, i) => body(mode(i), i)).join("\n"));
    const before = { file: file(() => input) };
    const after = { file: file(() => output) };
    expect(revisions(before, after, encode.replay)).toMatchObject({
      intervened: n,
      covered: n,
      coordinated: n,
      statements: n,
    });
    const elsewhere = encode(body(input, n));
    expect(
      revisions({ ...before, elsewhere }, { ...after, elsewhere }).coordinated
    ).toBe(0);
    const miss = Math.abs(index % n);
    expect(
      revisions(before, { file: file((i) => (i === miss ? input : output)) })
    ).toMatchObject({ covered: n - 1, coordinated: 0 });
  },
  options
);
it.prop(
  "scope collisions, altered arms and altered opaque operands remain different kinds of evidence",
  { n: size, x: Schema.Int },
  ({ n, x }) => {
    const call = `if (x === ${x}) run();`,
      next = call.replace("===", "!==");
    const change = (a, b) => revisions({ f: encode(a) }, { f: encode(b) });
    expect(change(call.repeat(n), next.repeat(n))).toMatchObject({
      ambiguousOld: n,
      matched: 0,
    });
    expect(change(call, next.replace("run", "walk"))).toMatchObject({
      covered: 1,
      statements: 0,
    });
    expect(
      change(
        `if (f(x === ${x}) === 0) run();`,
        `if (f(x !== ${x}) === 0) run();`
      )
    ).toMatchObject({ covered: 0, statements: 1 });
    expect(
      change(`function a(){${call}}`, `function b(){${next}}`).matched
    ).toBe(0);
  },
  options
);
