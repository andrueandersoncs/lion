import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { audit } from "../branch/charge.mjs";
import { compiler } from "../branch/language.mjs";
import { changes, unchanged } from "./local.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid run count");
}
const options = { arbitrary: { runs } };
const size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }));
const defs = { $whenSame: "$0 === $1", $askNot: "!$0" };
const generate = compiler(defs);

it.prop(
  "complete checks include punctuation and operators before, inside and after the replaced expressions",
  {
    n: size,
    which: Schema.Literals(["++x", "x++", "!x", "/*x*/ x"]),
    mark: Schema.Literals(["𝄞", "I", "↔"]),
  },
  ({ n, which, mark }) => {
    const head = `function f(){const s="${mark}";`;
    const guards = "$whenSame(a,b) ".repeat(n);
    const changed = {
      "++x": "--x",
      "x++": "x--",
      "!x": "~x",
      "/*x*/ x": "/*y*/ x",
    }[which];
    const source = `${head + which};${guards}${which};return $askNot((${which}));}`;
    const output = generate(source);
    unchanged(audit(source, defs, output), output);
    for (const hit of output.matchAll(
      new RegExp(which.replace(/[+*/]/g, "\\$&"), "g")
    )) {
      const altered =
        output.slice(0, hit.index) +
        changed +
        output.slice(hit.index + which.length);
      expect(() => unchanged(audit(source, defs, altered), altered)).toThrow();
    }
    expect(output.split(which)).toHaveLength(4);
  },
  options
);

it.prop(
  "one operator change cannot spend a different mode or hide a second comparison",
  {
    same: Schema.Boolean,
    spaced: Schema.Boolean,
    skip: Schema.Boolean,
  },
  ({ same, spaced, skip }) => {
    const x = same ? "===" : "!==",
      y = same ? "!==" : "===";
    const space = spaced ? "  " : " ";
    const defs = {
      $askGuard: `$0 ${x} $1 && $2 < $3`,
      $whenOpposite: `$0 ${y} $1 && $2 < $3`,
      $askBoth: `$0 ${y} $1 && $2 <= $3`,
      ...(skip ? {} : { $askInclusive: `$0${space}${x} $1 && $2 <= $3` }),
    };
    const [polarity, bound] = changes(defs).$askGuard;
    expect(polarity.relaxed).toBe(false);
    expect(bound.relaxed).toBe(!skip);
    expect(bound.next).toBe(spaced || skip ? undefined : "$askInclusive");
  },
  options
);
it.prop(
  "only leading trivia inside a call may be discarded when inserting an operand",
  { n: size },
  ({ n }) => {
    const trivia = `/*${"x".repeat(n)}*/`;
    const source = `$askNot(${trivia} x);`;
    const expanded = generate(source);
    expect(expanded).toBe("!x;");
    unchanged(audit(source, defs, expanded), expanded);
    const inner = `$askNot((${trivia} x));`;
    expect(generate(inner)).toBe(`!(${trivia} x);`);
    expect(() => audit(inner, defs, "!(x);")).toThrow();
  },
  options
);
