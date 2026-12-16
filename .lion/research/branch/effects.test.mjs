import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compare, compile, malformed } from "./effects.mjs";
import { operation } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs <= 0) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs } };
const field = Schema.Literals([0, 1, "", true, false, "value"]);
const row = Schema.Tuple(Array.from({ length: 10 }, () => field));

it.prop(
  "nested unbraced branches preserve writes, labeled jumps, completion and finally after relocation",
  { rows: Schema.Tuple([row, row, row]), index: Schema.Int },
  ({ rows, index }) => {
    const full = compare(rows);
    const at = 1 + Math.abs(index % full.calls);
    const interrupted = compare(rows, at);
    expect(interrupted.threw).toBe(true);
    expect(interrupted.calls).toBe(at);
    expect(interrupted.trace.at(-1)).toMatch(/^after /);
    expect(interrupted.trace.filter(Number.isInteger)).toEqual(
      full.trace.filter(Number.isInteger).slice(0, at)
    );
  },
  options
);

const condition = "$0 === $1 || $0 === $2";
const command = operation("$whenMatch", condition);
const question = operation("$askMatch", condition);
it.prop(
  "a direct question returns its decision while a command enters just the selected arm, preserving exact failures",
  {
    first: Schema.Boolean,
    second: Schema.Boolean,
    failArm: Schema.Boolean,
    stop: Schema.Literals([0, 1, 2, 3, 4, 5]),
  },
  ({ first, second, failArm, stop }) => {
    const reads = first ? [0, 1] : [0, 1, 0, 2];
    const yes = first || second;
    const fails = stop > 0 && stop <= reads.length;
    for (const run of [question, command]) {
      const trace = [];
      const fault = {},
        exit = {};
      const read = (i) => {
        trace.push(i);
        if (trace.length === stop) {
          throw fault;
        }
        return [0, first ? 0 : 1, 2, second ? 2 : 3][trace.length - 1];
      };
      const arm =
        (branch) =>
        (...args) => {
          trace.push([branch, args.length]);
          if (failArm) {
            throw exit;
          }
          return exit;
        };
      let result,
        threw = false;
      try {
        result = run(read, arm("then"), arm("else"));
      } catch (error) {
        result = error;
        threw = true;
      }
      const expected = fails ? reads.slice(0, stop) : [...reads];
      if (!fails && run === command) {
        expected.push([yes ? "then" : "else", 0]);
      }
      expect(trace).toEqual(expected);
      expect(threw).toBe(fails || (run === command && failArm));
      expect(result).toBe(fails ? fault : run === command ? exit : yes);
    }
  },
  options
);

const grouped = runInThisContext(
  compile(`(x,y,z) => {
  $whenPresent((x || y), z)
    $whenPresent(x, (y && z)) return 1;
    else return 2;
  return 3;
}`)
);
it.prop(
  "grouped mixed conditions keep the nearest else, including a skipped outer test",
  { x: Schema.NullOr(field), y: Schema.NullOr(field), z: field },
  ({ x, y, z }) => {
    const expected = ((x || y) ?? z) ? ((x ?? (y && z)) ? 1 : 2) : 3;
    expect(grouped(x, y, z)).toBe(expected);
  },
  options
);

it.prop(
  "malformed applications fail while lookalike comments and quoted data remain byte exact",
  {
    suffix: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: 100_000 })
    ),
  },
  ({ suffix }) => {
    const x = `x${suffix}`;
    for (const invalid of ["$when", `$ask${x}!`, `$when_${x}`]) {
      expect(() => operation(invalid, "$0")).toThrow();
    }
    for (const source of Object.values(malformed(x))) {
      expect(() => compile(source)).toThrow();
    }
    const text = `$whenFlag(${x})`;
    const body = `// ${text}\nreturn "${text}"; /* ${text} */`;
    expect(compile(`${text} ${body}`)).toBe(`if (${x}) ${body}`);
  },
  options
);
