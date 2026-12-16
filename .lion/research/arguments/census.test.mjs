import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { specification, typescript } from "./census.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }));

it.prop(
  "references follow the closest binding through shadowing, destructuring and closures, without counting a wrapper as a direct transfer",
  {
    n: size,
    name: Schema.Literals(["k", "model", "context", "__proto__"]),
    wrap: Schema.Literals([
      "(x)",
      "x!",
      "x as unknown",
      "x satisfies unknown",
      "<unknown>x",
    ]),
  },
  ({ n, name, wrap }) => {
    const text = `function host({p:[x]}, ${name}, ...r) {
     send?.(x,...r,${name});
     {const ${name}=1; send(${name},x.value)}
     return (${name})=>new C(${name},x,r,${wrap},...r,g(x),${new Array(n).fill(name).join(",")});
   }`;
    const stats = typescript({ "probe.ts": text });
    expect(stats).toMatchObject({
      calls: 3,
      news: 1,
      args: 12 + n,
      forwarded: 6 + n,
      wrapped: 1,
      spread: 2,
      spreadForwarded: 2,
      shadowed: 1,
      destructured: 3,
      rest: 1,
      rebound: 1 + n,
      captured: 3,
    });
  },
  options
);

it.prop(
  "the special grammar excludes binder and quoted data positions from calls and keeps theorem operands separate",
  { n: size, alias: Schema.Literals(["f", "apply", "read"]) },
  ({ n, alias }) => {
    const call = ["array/make", ...new Array(n).fill(2)];
    const body = [
      "begin",
      ["define", "y", ["quote", call]],
      [
        "cond",
        [["=", "x", 2], call],
        ["else", ["lambda", ["x"], ["number/add", "x", 1]]],
      ],
    ];
    const spec = {
      functions: [{ name: alias, params: [["x", "number"]], body }],
      constants: [{ value: ["quote", call] }],
      theorems: [
        {
          goal: [
            "forall",
            [["?w", "value/integer?"]],
            ["=", [alias, "?w"], call],
          ],
        },
      ],
    };
    const measure = () => specification({ "probe.json": JSON.stringify(spec) });
    expect(measure()).toMatchObject({
      functions: { args: n + 2, calls: 2, special: 11, clauses: 2 },
      constants: { args: 0, special: 1 },
      specs: { args: n + 2, special: 12 },
      theorems: { local: 1, operator: n, args: n + 1, special: 4 },
    });
    body[2].pop();
    expect(measure).toThrow();
    spec.functions[0].body = ["unknown-head", call];
    expect(measure).toThrow();
  },
  options
);
