import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { inspect } from "./coverage.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const length = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
);
const options = { arbitrary: { runs } };
it.prop(
  "nested controls in actions, conditions and nested functions contribute exactly once",
  { n: length, closed: Schema.Boolean },
  ({ n, closed }) => {
    const inner = "if(a?.b || c)return false;".repeat(n);
    const answer = closed ? "return true;" : "throw new Error()";
    const raw = `function f(){ if(a && p()) return () => {${inner}}; if (a?.b || c){${answer}} }`;
    const { full, fixed, controls, conflicts } = inspect([["input.ts", raw]]);
    expect(controls).toBe(5 + 3 * n);
    expect(full.union).toBe(controls);
    expect(full.outer).toBe(n + 2);
    expect(full.result).toBe(3 * n);
    expect(full.overlap).toBe(3 * n);
    expect(fixed.union).toBe(3 * (n + Number(closed)));
    expect(conflicts).toBe(Number(closed));
  },
  options
);
it.prop(
  "a second statement prevents deletion of the surrounding branch",
  { n: length, b: Schema.Boolean },
  ({ n, b }) => {
    const prefix = "if(x){",
      end = "return undefined;}";
    const result = inspect([
      [
        "file.ts",
        `function f(){for(;;){${prefix}${"side();".repeat(n)}${end}${prefix}${b ? "continue;" : "return;"}} } }`,
      ],
    ]);
    expect(result.full.union).toBe(1);
    expect(result.fixed.union).toBe(1);
    expect(result.controls).toBe(3); // Loop and two guards.
  },
  options
);
