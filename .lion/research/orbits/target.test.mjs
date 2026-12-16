import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { target } from "./target.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const pairs = [
  ["<", "lt"],
  ["<=", "le"],
  [">", "gt"],
  [">=", "ge"],
  ["===", "eq"],
  ["!==", "ne"],
];
const prefix = "export const f = (x:number,y:number,b:boolean):number => ";
const good = `${prefix}Math.max(x,y);`;
const faults = [
  good.replace("export ", ""),
  good.replace("const", "let"),
  good.replace("const", "var"),
  good.replace("x:number", "x"),
  good.replace("x:number", "x?:number"),
  good.replace("x:number", "x:number=3"),
  good.replace("x:number", "x:number|string"),
  good.replace("x:number", "[x]:number[]"),
  good.replace("y:number", "x:number"),
  good.replace("b:boolean", "Math:boolean"),
  good.replace("b:boolean", "...b:boolean[]"),
  good.replace("(x:", "async (x:"),
  good.replace("f =", "f = <T>"),
  good.replace(":number =>", ":boolean =>"),
  good.replace(":number =>", "=>"),
  good.replace("b:boolean", "b:unknown"),
  `const Math = other;${good}`,
  `import {math as Math} from "env";${good}`,
  `function Math() {}${good}`,
  `const x=1;${good}`,
  good + good,
  `const setup=install();${good}`,
  `${good}Math.max=evil;`,
  good.replace("Math.max(x,y)", "Math.max?.(x,y)"),
  "export function f(x:number):number {return x;} const g=(f=evil);",
  `${prefix}{if(b){return x;}}`,
  `${prefix}{if (b){return x;}else{return y;}return z;}`,
  `${prefix}{return x;return y;}`,
  `${prefix}{return x;sideEffect();}`,
  `${prefix}{let n=x;return n;}`,
  `${prefix}{if(false){throw x;}return x;}`,
  `${prefix}{return;}`,
  `${prefix}{return x;`,
  `${prefix}b ? x : false`,
  `${prefix}(x && y)`,
  `${prefix}(b && x)`,
  `${prefix}x?x:y`,
  `${prefix}b ? x : undefined`,
];
const badNumbers = [
  "-0",
  "-0.0",
  "1e-999",
  "1e4",
  "0.1",
  "1.0",
  "9007199254740992",
  "010",
  "0x12",
  "1n",
  "NaN",
  "Infinity",
  "'1'",
  "unknownName",
  "x+0",
  "-x",
  "~x",
  "x++",
  "x = 1",
  "(x,y)",
  "b as unknown as number",
  "Number(x)",
  "sideEffect()",
  "f(x,y,b)",
  "Math.min(x)",
  "Math.max(x,y,0)",
  "Math.max(x,b)",
  "Math.min(...[x,y])",
  "Math?.min(x,y)",
  "Math.min<string>(x,y)",
  "Math['min'](x,y)",
  "obj.max(x,y)",
  "Math.abs(x)",
  "(Math.max as any)(x,y)",
  "(x as any)",
  "(x as unknown as boolean) ? y : 0",
];
const badTruth = [
  "!x",
  "b == true",
  "false < b",
  "b === x",
  "b || 1",
  "x != y",
  "!!x",
  "b && sideEffect()",
  "b && (x as unknown as boolean)",
];
beforeAll(() => {
  for (const text of faults) {
    expect(target(text, "f"), text).toBeNull();
  }
  for (const expr of badNumbers) {
    expect(target(prefix + expr, "f"), expr).toBeNull();
  }
  expect(target(good, "other")).toBeNull();
});

it.prop(
  "preserves parameter positions, strict operators, branches and all constants across return and expression syntax",
  {
    n: Schema.Int,
    op: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: pairs.length - 1 })
    ),
    min: Schema.Boolean,
    expr: Schema.Boolean,
    declaration: Schema.Boolean,
    both: Schema.Boolean,
    equality: Schema.Boolean,
  },
  ({ n: value, op, min, expr, declaration, both, equality }) => {
    // Schema.Int can generate -0. Interpolation emits the literal 0.
    // An actual "-0" token sequence is separately refused in badNumbers.
    const n = Number(String(value));
    const [sym, tag] = pairs[op];
    const pick = min ? "min" : "max";
    const test = `(b ${equality ? "===" : "!=="} false) ${both ? "&&" : "||"} ((x as unknown as number) ${sym} y)`;
    const left = `Math.${pick}(x,${n})`;
    const right = "!b ? y : (<number>x)";
    const body = expr
      ? `${test} ? ${left} : (${right})`
      : `{if(${test}){return ${left};}return ${right};}`;
    const code = declaration
      ? `export function f(x:number,y:number,b:boolean):number ${expr ? `{return ${body};}` : body}`
      : prefix + body;
    const x = ["var", 0],
      y = ["var", 1],
      b = ["var", 2];
    expect(target(code, "f")).toEqual({
      params: [
        ["x", "number"],
        ["y", "number"],
        ["b", "boolean"],
      ],
      returns: "number",
      expr: [
        "if",
        [both ? "and" : "or", [equality ? "eq" : "ne", b, false], [tag, x, y]],
        [pick, x, n],
        ["if", ["not", b], y, x],
      ],
    });
  },
  options
);

it.prop(
  "neither short-circuiting nor an impossible arm can hide a refused operand",
  {
    bad: Schema.Literals(badNumbers),
    guard: Schema.Literals(badTruth),
    n: Schema.Int,
  },
  ({ bad, guard, n: value }) => {
    const n = Number(String(value));
    const valid = `${prefix}false ? x : ${n}`;
    expect(target(valid, "f")?.expr).toEqual(["if", false, ["var", 0], n]);
    expect(target(`${prefix}false ? (${bad}) : ${n}`, "f")).toBeNull();
    expect(
      target(`${prefix}{if (true || (${guard}))return ${n};return 0;}`, "f")
    ).toBeNull();
  },
  options
);
