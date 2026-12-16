import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { count } from "./count.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }));
const action = {
  undefined: "return undefined",
  false: "return false",
  true: "return true",
  null: "return null",
  "[]": "return []",
  void: "return",
  break: "break",
  continue: "continue",
};

it.prop(
  "recovers all the operands in order and charges one open response per variable exit",
  {
    n: size,
    test: Schema.Literals(["truth", "!", "===", "!==", "<", "<=", ">", ">="]),
    exit: Schema.Literals([...Object.keys(action), "return", "throw"]),
  },
  ({ n, test, exit }) => {
    const rows = [],
      args = [];
    const open = exit === "return" || exit === "throw";
    for (let i = 0; i < n; i++) {
      const lhs = `$askReady(${i}, a)`,
        rhs = `other[${i}]`,
        answer = `run(() => (${i}, b))`;
      args.push(lhs);
      let guard = test === "!" ? `!${lhs}` : lhs;
      if (test !== "!" && test !== "truth") {
        args.push(rhs);
        guard += ` ${test} ${rhs}`;
      }
      if (open) {
        args.push(answer);
      }
      const outcome = open ? `${exit} ${answer}` : action[exit];
      rows.push(`if (${guard}) {\n      ${outcome};\n    }`);
    }
    const file = (source) => ({
      "z.ts": `function f(){\n  while (q()) {\n    ${source}\n  }\n  return $askOuter(y);\n}`,
      "a.ts": "const label = '🦁 $askReady(9)';",
    });
    const before = file(rows.join("\n    "));
    const transformed = (xs) => file(`$endTest(${xs.join(", ")});`);
    const defs = { $endTest: { test, exit } };
    expect(count(before, transformed(args), defs)).toEqual({
      sites: n,
      uses: 1,
      groups: Number(n > 1),
      files: 1,
      modules: ["z.ts"],
      args: args.length,
      open: open ? n : 0,
    });
    expect(() => count(before, transformed(args.slice(1)), defs)).toThrow();
    expect(() =>
      count(before, transformed(args.with(-1, "wrong")), defs)
    ).toThrow();
    if (args.length > 1) {
      expect(() =>
        count(before, transformed(args.toReversed()), defs)
      ).toThrow();
    }
  },
  options
);

it.prop(
  "rejects altered continuations, disappearing residual calls and edits outside the selected spans",
  { n: size, flag: Schema.Boolean },
  ({ n, flag }) => {
    const before = `function f() {\n  if (!check(${n})) {\n    return ${flag};\n  }\n  return $askNext(x);\n}`;
    const after = `function f() {\n  $endTest(check(${n}));\n  return $askNext(x);\n}`;
    const defs = { $endTest: { test: "!", exit: String(flag) } };
    const run = (a, b, def = defs) => count({ "x.ts": a }, { "x.ts": b }, def);
    expect(run(before, after).open).toBe(0);
    expect(() => run(before, after, {})).toThrow();
    expect(() =>
      run(before, after, { $endTest: { test: "!", exit: String(!flag) } })
    ).toThrow();
    expect(() => run(before, after.replace("$askNext(x)", "x"))).toThrow();
    expect(() =>
      run(before, after.replace("$askNext(x)", "$askNext(z)"))
    ).toThrow();
    expect(() =>
      run(before.replace("return ", "side(); return "), after)
    ).toThrow();
    expect(() =>
      run(before.replace("}\n", "} else side();\n"), after)
    ).toThrow();
    expect(() =>
      run(before, after.replace("$endTest(", "$endTest?.("))
    ).toThrow();
  },
  options
);
