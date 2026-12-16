import { expect, it } from "@effect/vitest";
import { createSession, safeStdlib } from "@lionlang/core";
import { Schema } from "effect";
import { catalog } from "../maxima/native.mjs";
import { chain, programs } from "./programs.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const through = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const range = (n) => Array.from({ length: n }, (_, i) => i);
const flags = (n, mask) => range(n).map((i) => Boolean(mask & (1 << i)));
const tasks = Object.fromEntries(programs().map((p) => [p.id, p]));
const original = Object.fromEntries(catalog().map((q) => [q.id, q]));

function execute(program, input, maxSteps = 100_000) {
  const events = [];
  function read(i) {
    events.push([i, input[i]]);
    return input[i];
  }
  const session = createSession({
    environment: { ...safeStdlib, "read-bit": read },
  });
  const run = () => session.evalSync(program, { limits: { maxSteps } });
  return { session, events, run };
}

it.prop(
  "a lambda reads the same bit twice and only enters the chosen short-circuit branch up to the public step limit",
  { mask: through(15), maxSteps: through(6) },
  ({ mask, maxSteps }) => {
    const bits = flags(4, mask);
    const expected = [];
    const read = (i) => {
      expected.push([i, bits[i]]);
      return bits[i];
    };
    const answer = read(0)
      ? read(0) && read(1) && read(2)
      : read(0) || read(2) || read(3);
    const { program } = tasks.repeat;
    const fresh = execute(program, bits);
    expect(fresh.run()).toBe(answer);
    expect(fresh.events).toEqual(expected);
    const limited = execute(program, bits, maxSteps);
    if (maxSteps > expected.length) {
      expect(limited.run()).toBe(answer);
    } else {
      expect(limited.run).toThrow(
        expect.objectContaining({
          _tag: "ResourceLimitError",
          limit: "steps",
          limitValue: maxSteps,
          actual: maxSteps + 1,
        })
      );
    }
    expect(limited.events).toEqual(
      expected.slice(0, Math.max(0, maxSteps - 1))
    );
  },
  options
);

it.prop(
  "eager rule programs visit all inputs and match the independent full database with missing flags retracted",
  {
    id: Schema.Literals(["negative", "hidden", "prefix", "chain"]),
    mask: through(63),
  },
  ({ id, mask }) => {
    const { n, program } = tasks[id];
    const control = original[id === "prefix" ? "overlap" : id];
    expect(n).toBe(control.n);
    const bits = flags(n, mask);
    const retained = range(n).filter((i) => bits[i]);
    const { run, events } = execute(program, bits);
    expect(run()).toEqual(control.ask(retained).value);
    expect(events).toEqual(range(n).map((i) => [i, bits[i]]));
  },
  options
);

it.prop(
  "a failed conjunction can retain a successful prefix and no positive proof",
  { left: through(2) },
  ({ left }) => {
    const { program } = tasks.prefix;
    const positive = execute(program, flags(4, 1 << left)).run();
    const empty = execute(program, flags(4, 0)).run();
    expect(positive.answer).toEqual([]);
    expect(positive.proof.proved).toBe(false);
    expect(positive.why).toEqual(positive.proof.reason);
    const step = positive.why.because[left];
    expect(step.because).toEqual([{ fact: ["flag", left], given: true }]);
    expect(step.but.absent).toEqual(["flag", left + 1]);
    expect(empty.why.because[left].because).toEqual([]);
  },
  options
);

// Independent of assuming, use a separate database with only the requested
// goal and its actual premise. Check the returned proof in a second call.
function direct(i, enabled) {
  const s = createSession();
  const goal = ["ok", i],
    fact = ["flag", i];
  s.evalSync([
    "begin",
    ["relation", "flag", ["id"]],
    ["relation", "ok", ["id"]],
    ["rule", goal, fact],
  ]);
  if (enabled) {
    s.evalSync(["fact", fact]);
  }
  const answer = s.evalSync(["query", goal]);
  const proof = s.evalSync(["proof/prove", goal]);
  const why = s.evalSync(["why", goal]);
  const valid = s.evalSync(["proof/valid?", ["quote", proof], ["quote", goal]]);
  return { answer, proof, why, valid };
}

it.prop(
  "a conditional chooses an actual goal and scoped change, verifies each reply in place and restores both flags",
  { mask: through(7) },
  ({ mask }) => {
    const bits = flags(3, mask);
    const { session, run, events } = execute(tasks.preview.program, bits);
    const i = Number(bits[2]);
    const answer = run();
    expect(events).toEqual([
      [0, bits[0]],
      [1, bits[1]],
      [2, bits[2]],
    ]);
    expect(answer.goal).toEqual(["ok", i]);
    expect(answer.before).toEqual(direct(i, bits[i]));
    expect(answer.during).toEqual(direct(i, !bits[2]));
    expect(answer.after).toEqual(answer.before);
    expect(answer.during.valid).toBe(!bits[2]);
    for (const j of [0, 1]) {
      expect(session.evalSync(["query", ["flag", j]])).toEqual(
        bits[j] ? [{}] : []
      );
    }
  },
  options
);

const n = 72;
const first = chain(n);
const traces = range(n + 1).map((stop) => {
  const { events, run } = execute(
    first,
    range(n).map((i) => i === stop)
  );
  return { answer: run(), events };
});
const distinct = new Set(traces.map(({ events }) => JSON.stringify(events)));

it.prop(
  "each of the 73 lazy paths ignores every later bit, including across fresh calls with a changed input",
  { stop: through(n), tail: through(255) },
  ({ stop, tail }) => {
    const suffix = flags(8, tail);
    const bits = range(n).map((i) => i === stop || (i > stop && suffix[i % 8]));
    const { events, run } = execute(first, bits);
    const answer = run();
    expect(distinct.size).toBe(n + 1);
    expect(answer).toBe(stop === n ? -1 : stop);
    expect(events).toEqual(
      range(Math.min(n, stop + 1)).map((i) => [i, i === stop])
    );
    expect({ answer, events }).toEqual(traces[stop]);
    expect(execute(chain(0), []).run()).toBe(-1);
    expect(() => chain(-1 - stop)).toThrow(RangeError);
    expect(() => chain(stop + 0.5)).toThrow(RangeError);
  },
  options
);
