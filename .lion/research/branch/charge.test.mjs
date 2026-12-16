import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { audit, ledger } from "./charge.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }));
const library = { $whenEqual: "$0 === $1", $askNot: "!$0" };
it.prop(
  "a dangling else belongs to the nearest conditional and every use has an exact emitted span",
  {
    n: size,
    otherwise: Schema.Boolean,
    mark: Schema.Literals(["red", "↔", "🦁"]),
  },
  ({ n, otherwise, mark }) => {
    const header = `function f(){const s="${mark} $whenEqual(x,y)"; /* $askNot(x) */ `;
    const tail = otherwise ? " else throw z;" : "";
    const source = `${header}${"$whenEqual(x,y) ".repeat(n)}return $askNot(y);${tail}}`;
    const expected = `${header}${"if (x === y) ".repeat(n)}return !y;${tail}}`;
    const { applications, guards } = audit(source, library);
    expect(guards.length).toBe(n);
    expect(applications.length).toBe(n + 1);
    for (const [i, g] of guards.entries()) {
      expect(g.depth).toBe(i);
      expect(g.output[1]).toEqual(applications[i].output);
      expect(expected.slice(...g.output[1])).toBe("x === y");
      expect(g.output[3] !== null).toBe(otherwise && i === n - 1);
    }
    expect(expected.slice(...applications.at(-1).output)).toBe("!y");
    expect(() =>
      audit(source, library, expected.replace("x === y", "x !== y"))
    ).toThrow();
    expect(() =>
      audit(source, library, expected.replace("return !y;", "return !x;"))
    ).toThrow();
  },
  options
);
it.prop(
  "ordinary branches inside operands and duplicate controls survive expansion",
  { flag: Schema.Boolean, n: size },
  ({ flag, n }) => {
    const operand = `run(()=>{if(${"!".repeat(n)}x) return ${flag};})`;
    const rules = { $whenRepeat: "$0 || $0" };
    const source = `function f(){ $whenRepeat(${operand}) return 0; }`;
    const { guards, applications } = audit(source, rules);
    expect(guards.map((g) => g.name)).toEqual(["$whenRepeat", null, null]);
    expect(applications[0].hidden).toBe(1 + n);
  },
  options
);
it.prop(
  "applications, definition selections and duplicate residuals are separate charges",
  { a: size, b: size, hidden: size },
  ({ a, b, hidden }) => {
    const uses = a + b,
      removed = a * 2 + b * 3;
    const row = {
      before: removed + hidden + 7,
      retained: 7,
      uses,
      when: b,
      headers: 2,
      templates: 4,
      branchDefinitions: 1,
      removed,
      hidden,
    };
    const after = 7 + hidden + uses + 7;
    expect(ledger(row)).toMatchObject({
      after,
      residual: hidden,
      extraPerWhen: after + b,
      extraPerUse: after + uses,
      withoutDefinitionBranch: after - 1,
    });
    for (const fault of [
      { removed: removed + 1 },
      { hidden: 0 },
      { retained: 6 },
    ]) {
      expect(() => ledger({ ...row, ...fault })).toThrow();
    }
  },
  options
);
