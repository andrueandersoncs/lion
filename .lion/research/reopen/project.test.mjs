import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { plan, project } from "./project.mjs";
import roles from "./roles.json" with { type: "json" };

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };

// Only compile constant test programs. Vary the replies and effects as data.
const run = (code, policy = roles) =>
  runInThisContext(
    `({syntax, environment, self, scope, resolveLogic, suspend, suspendArguments, answer, Effect, input, next, items}) => ${project(code, policy)}`
  );
const select = "$scope.cond(input, syntax, result => next(result))";
const choices = [run(select), run(select.replace("cond", "match"))];
const discard = run("$scope.begin(input, syntax, () => next())");
const altered = run(select, { ...roles, cond: "sequence" });
const capture = run("$scope.record(items, fields => next(fields))");

it.prop(
  "reopening uses the initial syntax and owner, asking and discarding resume differently",
  { waiting: Schema.Boolean, value: Schema.Int, fail: Schema.Boolean },
  ({ waiting, value, fail }) => {
    const env = {},
      self = () => value,
      scope = {},
      syntax = {},
      input = {};
    const trace = [];
    const stop = new Error("unreachable");
    const host = {
      syntax,
      environment: env,
      self,
      scope,
      input,
      resolveLogic: (x, wait, resume) => (waiting ? wait() : resume(x)),
      suspend: (...args) => args,
      Effect: { flatMap: (x, f) => f(x), succeed: (x) => x },
      answer: (x) => {
        trace.push(x);
        if (fail) {
          throw stop;
        }
        return value;
      },
      next: (...args) => args,
    };
    for (const test of [...choices, discard, altered]) {
      trace.length = 0;
      const asks = !waiting && choices.includes(test);
      if (asks && fail) {
        expect(() => test(host)).toThrow(stop);
      } else {
        const output = test(host);
        const expected = waiting
          ? [syntax, env, self, scope]
          : test === discard
            ? []
            : [asks ? value : undefined];
        expect(output).toHaveLength(expected.length);
        for (const [i, x] of expected.entries()) {
          expect(output[i]).toBe(x);
        }
      }
      expect(trace).toHaveLength(Number(asks));
      if (asks) {
        expect(trace[0]).toBe(input);
      }
    }
  },
  options
);

it.prop(
  "a constructor closes the supplied fields once without reopening an earlier sibling",
  { data: Schema.Array(Schema.Int).check(Schema.isMaxLength(16)) },
  ({ data }) => {
    const items = data.map((value) => ({ value }));
    let reads = 0;
    const out = capture({
      items,
      suspendArguments: (xs) => {
        reads++;
        return [...xs];
      },
      next: (xs) => xs,
      Effect: { map: (x, f) => f(x) },
    });
    expect(reads).toBe(1);
    expect(out).not.toBe(items);
    expect(out).toHaveLength(items.length);
    for (const [i, x] of items.entries()) {
      expect(out[i]).toBe(x);
    }
  },
  options
);

const invalid = [
  "$scope.cond(q, syntax, (x) => q(x))",
  "$scope.match(q, syntax, async x => x)",
  "$scope.begin(q, syntax, ...args)",
  "$scope.cond(q, syntax, () => 1)",
  "$scope.cond(q, syntax, a => a,)",
  "$scope.cond(q, syntax, a => $scope.match(syntax))",
  "$scope.record(tick(), p => p)",
  "$scope.record?.(xs, p => p)",
  "$scope.missing(expr)",
  "$scope.constructor(expr)",
  "$scope.call(values, (x,y) => y)",
  "$scope.begin(q, syntax, a => \\u0071(a))",
];
it.prop(
  "malformed roles, missing declarations and captured continuation operands are rejected",
  {
    i: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: invalid.length - 1 })
    ),
    tag: Schema.Int,
  },
  ({ i, tag }) => {
    expect(() => plan(tag)).toThrow(RangeError);
    expect(() => project(invalid[i], roles)).toThrow(SyntaxError);
    expect(() => project(select, {})).toThrow(SyntaxError);
    expect(() => project(select, { ...roles, cond: "construct" })).toThrow(
      SyntaxError
    );
  },
  options
);
