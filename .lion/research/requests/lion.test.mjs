import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { bind, give, recheck, request, run, under } from "./kernel.mjs";
import { interpret } from "./lion.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const integer = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const word = (max, length) =>
  Schema.Array(integer(max)).check(Schema.isMaxLength(length));
const bit = integer(1);
const flip = (world) => 1 - world;

it.prop(
  "leaving an edited scope restores the destination for every continuation, in reply order",
  { origin: bit, prefix: word(3, 5), suffix: word(3, 5) },
  ({ origin, prefix, suffix }) => {
    const destination = flip(origin);
    const tables = [];
    tables[origin] = [0, ...prefix, 0];
    tables[destination] = [1, ...suffix, 1];
    const seen = [];
    const read = request((w) => {
      seen.push(w);
      return tables[w];
    });
    const next = (x) => bind(read, (y) => give([x, y]));
    const product = (xs, ys) => {
      const out = [];
      for (const x of xs) {
        for (const y of ys) {
          out.push([x, y]);
        }
      }
      return out;
    };
    const first = tables[origin];
    expect(run(bind(under(flip, read), next), origin, destination)).toEqual(
      product(first, tables[destination])
    );
    expect(seen).toEqual([origin, ...first.map(() => destination)]);
    seen.length = 0;
    expect(run(under(flip, bind(read, next)), origin, destination)).toEqual(
      product(first, first)
    );
    expect(seen).toEqual([origin, ...first.map(() => origin)]);
    seen.length = 0;
    expect(
      run(
        bind(
          under(
            flip,
            request(() => [])
          ),
          next
        ),
        origin,
        destination
      )
    ).toEqual([]);
    expect(seen).toEqual([]);
  },
  options
);

it.prop(
  "recheck reopens a waiting request exactly at its use and leaves a closed value alone",
  { origin: bit, token: integer(255) },
  ({ origin, token }) => {
    const dest = flip(origin);
    const trace = [];
    const ask = (from) => {
      trace.push(["build", from]);
      return request((at) => {
        trace.push(["force", at]);
        return [[from, at, token]];
      })(from);
    };
    const closed = (from) => {
      trace.push(["closed", from]);
      return give([from, token])(from);
    };
    expect(run(recheck(closed), origin, dest)).toEqual([[origin, token]]);
    expect(run(ask, origin, dest)).toEqual([[origin, dest, token]]);
    expect(run(recheck(ask), origin, dest)).toEqual([[dest, dest, token]]);
    expect(trace).toEqual([
      ["closed", origin],
      ["build", origin],
      ["force", dest],
      ["build", origin],
      ["build", dest],
      ["force", dest],
    ]);
    expect(run(under(flip, recheck(ask)), origin, dest)).toEqual([
      [origin, origin, token],
    ]);
    expect(run(recheck(under(flip, ask)), origin, dest)).toEqual([
      [dest, origin, token],
    ]);
  },
  options
);

it.prop(
  "the failing continuation keeps its error identity and prevents later reads",
  { origin: bit, values: word(3, 6), index: integer(7) },
  ({ origin, values, index }) => {
    const xs = [0, ...values, 1],
      stop = index % xs.length;
    const error = new Error("reply");
    const seen = [];
    const p = bind(
      under(
        flip,
        request(() => xs)
      ),
      (x) =>
        request((w) => {
          seen.push([w, x]);
          if (seen.length === stop + 1) {
            throw error;
          }
          return [x];
        })
    );
    let caught;
    try {
      run(p, origin, flip(origin));
    } catch (reason) {
      caught = reason;
    }
    expect(caught).toBe(error);
    expect(seen).toEqual(xs.slice(0, stop + 1).map((x) => [flip(origin), x]));
  },
  options
);

// The two relations share the same two vertices. A word lists fact insertions
// in arbitrary order. Bits encode the arm, public vertex and private witness.
const variables = { label: integer(255), reverse: Schema.Boolean };
const arm = (i) => (i < 4 ? "left" : "right");
function observe({
  label,
  reverse,
  shared,
  delayed,
  b,
  nested,
  rename,
  word: input,
}) {
  const x = `?item${label}`,
    y = `?local${label}`;
  const names = reverse ? ["right", "left"] : ["left", "right"];
  const local = (v, body) => ["exists", [v], body];
  const arms = names.map((name, i) => {
    const slot = shared || !rename || !i ? y : `?other${label}`;
    const term = [name, x, slot];
    return shared ? term : local(slot, term);
  });
  const disjunction = ["or", ...arms];
  const goal = shared ? local(y, disjunction) : disjunction;
  const claim = ["grant", "a"];
  const valid = ["proof/valid?", "old", ["quote", claim]];
  const guard = delayed
    ? ["cond", [["grant", "b"], true], ["else", true]]
    : true;
  const check = ["cond", [guard, valid], ["else", ["number/divide", 1, 0]]];
  const view = {
    grant: claim,
    guard,
    valid: check,
    truth: goal,
    rows: ["query", goal],
    values: ["find", x, goal],
    why: ["why", claim],
  };
  if (nested) {
    view.inner = [
      "assuming",
      ["fact", claim],
      { grant: claim, valid: check, why: ["why", claim] },
    ];
    view.restored = claim;
  }
  const code = [
    "begin",
    ["relation", "grant", ["who"]],
    ["relation", "left", ["x", "y"]],
    ["relation", "right", ["x", "y"]],
    [
      "fact",
      claim,
      ...(b ? [["grant", "b"]] : []),
      ...[...new Set(input)].map((i) => [arm(i), (i >> 1) & 1, i & 1]),
    ],
    ["define", "old", ["proof/prove", claim]],
    {
      before: valid,
      preview: ["assuming", ["retract", claim], view],
      after: claim,
    },
  ];
  const program = JSON.parse(JSON.stringify(code));
  const actual = evalLionSync(program);
  expect(interpret(program)).toStrictEqual(actual);
  return { actual, program };
}

it.prop(
  "renaming private slots and permuting insertions agrees with Lion for all observations",
  {
    ...variables,
    shared: Schema.Boolean,
    delayed: Schema.Boolean,
    b: Schema.Boolean,
    nested: Schema.Boolean,
    rename: Schema.Boolean,
    word: word(7, 14),
  },
  (input) => {
    const { actual } = observe(input);
    const ordered = input.reverse ? ["right", "left"] : ["left", "right"];
    const keys = new Set();
    for (const name of ordered) {
      for (const i of input.word) {
        if (arm(i) === name) {
          keys.add(input.shared ? i % 4 : i);
        }
      }
    }
    const xs = [...keys].map((i) => (i >> 1) & 1);
    expect(actual.preview.rows).toEqual(
      [...new Set(xs)].map((x) => ({ [`item${input.label}`]: x }))
    );
    expect(actual.preview.values).toEqual(xs.sort((a, b) => a - b));
    expect(actual.preview.truth).toBe(keys.size > 0);
    expect(actual.preview.valid).toBe(!input.delayed);
    expect([actual.before, actual.preview.grant, actual.after]).toEqual([
      true,
      false,
      true,
    ]);
    if (input.nested) {
      expect([actual.preview.inner.grant, actual.preview.restored]).toEqual([
        true,
        false,
      ]);
    }
  },
  options
);

it.prop(
  "the two mutations change different observations and both leave the shared delayed control intact",
  { ...variables, edge: integer(3), b: Schema.Boolean, rename: Schema.Boolean },
  (input) => {
    const sample = {
      ...input,
      word: [input.edge + 4, input.edge],
      nested: true,
    };
    const { actual, program } = observe({
      ...sample,
      shared: false,
      delayed: false,
    });
    const x = input.edge >> 1;
    expect(actual.preview.values).toEqual([x, x]);
    expect(actual.preview.valid).toBe(true);
    expect(interpret(program, { early: true })).toStrictEqual({
      ...actual,
      preview: { ...actual.preview, values: [x] },
    });
    expect(interpret(program, { late: true })).toStrictEqual({
      ...actual,
      preview: { ...actual.preview, valid: false },
    });
    const control = observe({ ...sample, shared: true, delayed: true });
    expect(
      interpret(control.program, { early: true, late: true })
    ).toStrictEqual(control.actual);
  },
  options
);

it.prop(
  "unary alternatives deduplicate in encounter order while find sorts the scalar answers",
  { ...variables, word: word(3, 10) },
  ({ label, reverse, word: input }) => {
    const x = `?single${label}`;
    const names = reverse ? ["right", "left"] : ["left", "right"];
    const goal = ["or", ...names.map((name) => [name, x])];
    const facts = [...new Set(input)].map((i) => [arm(i * 2), i % 2]);
    const program = [
      "begin",
      ["relation", "left", ["x"]],
      ["relation", "right", ["x"]],
      ...(facts.length ? [["fact", ...facts]] : []),
      { truth: goal, rows: ["query", goal], values: ["find", x, goal] },
    ];
    const actual = evalLionSync(program);
    expect(interpret(program)).toStrictEqual(actual);
    const xs = new Set();
    for (const name of names) {
      for (const [rel, v] of facts) {
        if (rel === name) {
          xs.add(v);
        }
      }
    }
    expect(actual.rows).toEqual([...xs].map((v) => ({ [x.slice(1)]: v })));
    expect(actual.values).toEqual([...xs].sort((a, b) => a - b));
  },
  options
);
