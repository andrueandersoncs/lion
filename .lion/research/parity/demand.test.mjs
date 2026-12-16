import { realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";

const root = process.env.LION_CANDIDATE;
if (!(root && isAbsolute(root))) {
  throw new Error("LION_CANDIDATE must name an absolute built core directory");
}
const entry = realpathSync(join(root, "dist/index.mjs"));
const production = realpathSync("packages/core/dist/index.mjs");
if (entry === production) {
  throw new Error("Candidate resolves to production");
}
const load = (path) => import(/* @vite-ignore */ pathToFileURL(path).href);
const reference = await load(production);
const candidate = await load(entry);
if (
  candidate.LogicDatabase === reference.LogicDatabase ||
  candidate.LogicError === reference.LogicError ||
  candidate.evalLionSync === reference.evalLionSync ||
  candidate.createDatabase() instanceof reference.LogicDatabase
) {
  throw new Error("Candidate must load an independent evaluator and classes");
}

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const small = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
);
const connective = Schema.Literals(["and", "or"]);
const mark = (i, value) => [i % 2 ? "immediate" : "pending", i, value];
const indices = (length) => Array.from({ length }, (_, i) => i);

// Observe the same calls both immediately and across an Effect suspension.
// Render each runtime's own logic objects before comparing across instances.
function observe(runtime, program, maxSteps) {
  const trace = [];
  const immediate = (i, value) => {
    trace.push(i);
    return value;
  };
  const environment = {
    ...runtime.safeStdlib,
    immediate,
    pending: (i, value) => Effect.sync(() => immediate(i, value)),
    reject: (i) =>
      Effect.suspend(() => {
        trace.push(i);
        return Effect.fail(new runtime.LogicError({ message: `blocked ${i}` }));
      }),
  };
  let answer;
  try {
    answer = runtime.evalLionSync(structuredClone(program), {
      environment,
      limits: maxSteps === undefined ? undefined : { maxSteps },
    });
  } catch (error) {
    if (!error?._tag) {
      throw error;
    }
    return { trace, error: JSON.parse(JSON.stringify(error)) };
  }
  const value = JSON.parse(JSON.stringify(answer));
  if (answer?.form) {
    return { trace, value, form: answer.form, variables: answer.variables };
  }
  if (answer?.why) {
    const goal = answer.why.fact;
    return {
      trace,
      value,
      checks: [
        runtime.verifyProof(answer.proof),
        runtime.verifyProof(answer.why, goal),
        runtime.verifyProof(answer.why, ["keep", goal[1] + 1]),
      ],
    };
  }
  return { trace, value };
}

function both(program, maxSteps) {
  const expected = observe(reference, program, maxSteps);
  const actual = observe(candidate, program, maxSteps);
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  return actual;
}

it.prop(
  "nested calls request precisely the deciding prefix and expose its step cost",
  {
    op: connective,
    enabled: Schema.Boolean,
    bits: Arbitrary.array(Arbitrary.schema(Schema.Boolean), { maxLength: 10 }),
  },
  ({ op, enabled, bits }) => {
    const body = [op, ...bits.map((bit, i) => mark(i + 1, bit))];
    const program = ["implies", ["not", ["was", mark(0, !enabled)]], body];
    const first = bits.indexOf(op === "or");
    const work = 1 + (enabled ? (first < 0 ? bits.length : first + 1) : 0);
    const value =
      !enabled || (op === "and" ? bits.every(Boolean) : bits.some(Boolean));
    expect(both(program, work)).toEqual({ value, trace: indices(work) });
    expect(both(program, work - 1)).toMatchObject({
      trace: indices(work - 1),
      error: {
        _tag: "ResourceLimitError",
        limit: "steps",
        limitValue: work - 1,
        actual: work,
      },
    });
  },
  options
);

it.prop(
  "a deciding Boolean skips a failed call only while there is no prior unresolved goal",
  { op: connective, n: small },
  ({ op, n }) => {
    const stop = op === "or";
    const tail = [mark(0, stop), ["reject", 1], mark(2, n)];
    expect(both([op, ...tail])).toEqual({ trace: [0], value: stop });
    expect(both([op, ["=", "?x", n], ...tail])).toEqual({
      trace: [0, 1],
      error: { _tag: "LogicError", message: "blocked 1" },
    });
  },
  options
);

it.prop(
  "unresolved operands keep their order, duplicates, implication premises and waiting expressions",
  { op: connective, n: small, more: Arbitrary.array(small, { maxLength: 8 }) },
  ({ op, n, more }) => {
    const stop = op === "or";
    const first = ["=", "?x", n];
    const waiting = ["was", ["cond", [["=", "?y", n], true], ["else", false]]];
    const parts = [
      ["implies", true, ["not", ["=", "?z", n + 1]]],
      ["implies", first, false],
      ...more.map((v) => ["=", "?extra", v]),
      waiting,
      first,
    ];
    const program = [op, !stop, first, mark(0, stop), ...parts, mark(1, !stop)];
    expect(both(program)).toMatchObject({
      trace: [0, 1],
      form: op,
      value: [op, first, stop, ...parts],
    });
  },
  options
);

it.prop(
  "the first invalid operand wins and a dynamic lexical binding bypasses connective dispatch",
  { op: Schema.Literals(["and", "or", "not", "was", "implies"]), n: small },
  ({ op, n }) => {
    const args = [mark(0, n), mark(1, n + 1)];
    const arity = op === "not" || op === "was" ? 1 : 2;
    const failure = ["eval", ["quote", [op, ...args.slice(0, arity)]]];
    expect(both(failure)).toEqual({
      trace: [0],
      error: {
        _tag: "LogicError",
        message: `${op} expects goals or booleans, but found ${n}.`,
      },
    });
    const shadow = [
      ["lambda", [op], ["eval", ["quote", [op, ...args]]]],
      ["lambda", ["a", "b"], ["number/add", "a", "b"]],
    ];
    expect(both(shadow)).toEqual({ trace: [0, 1], value: 2 * n + 1 });
    expect(both(["implies", mark(0, false), args[1]])).toEqual({
      trace: [0],
      value: true,
    });
    expect(both(["implies", mark(0, true), args[1]])).toEqual({
      trace: [0, 1],
      error: {
        _tag: "LogicError",
        message: `implies expects goals or booleans, but found ${n + 1}.`,
      },
    });
  },
  options
);

it.prop(
  "a waiting rule, a previous state, restored rows and independently checked relational evidence agree",
  { n: small },
  ({ n }) => {
    const wait = ["cond", [["=", "?x", n + 1], true], ["else", false]];
    const rule = [
      "rule",
      ["keep", "?x"],
      ["and", ["item", "?x"], ["not", wait]],
    ];
    const goal = ["keep", n];
    const program = [
      "begin",
      ["relation", "item", ["v"]],
      ["fact", ["item", n], ["item", n + 1]],
      ["relation", "keep", ["v"]],
      rule,
      {
        retained: ["query", ["keep", "?x"]],
        removed: [
          "assuming",
          ["retract", ["item", n]],
          ["query", ["and", ["was", ["item", "?x"]], ["not", ["item", "?x"]]]],
        ],
        restored: [
          "query",
          ["and", ["item", "?x"], ["or", ["keep", "?x"], ["=", "?x", n + 1]]],
        ],
        why: ["why", goal],
        proof: ["proof/prove", ["implies", ["item", n], goal]],
      },
    ];
    expect(both(program)).toMatchObject({
      trace: [],
      checks: [true, true, false],
      value: {
        retained: [{ x: n }],
        removed: [{ x: n }],
        restored: [{ x: n }, { x: n + 1 }],
        why: { fact: goal, rule },
        proof: { proved: true, facts: [["item", n]] },
      },
    });
  },
  { arbitrary: { runs: Math.ceil(runs / 10) } }
);
