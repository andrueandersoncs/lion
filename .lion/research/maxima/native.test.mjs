import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { catalog, controls } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const through = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const rows = Object.fromEntries(catalog().map((q) => [q.id, q]));
const report = controls();
const supports = {
  chain: [[0], [1], [2], [3], [4], [5]],
  shadow: [[0, 1], [0]],
  swap: [[0], [0, 1]],
  overlap: [
    [0, 1],
    [1, 2],
    [2, 3],
  ],
  separate: [
    [0, 1],
    [2, 3],
  ],
};
const indices = (n, mask) =>
  Array.from({ length: n }, (_, i) => i).filter((i) => mask & (1 << i));
const flag = (i) => ["flag", i];
const goal = ["ok", 1];

it.prop(
  "positive cases select the first surviving conjunction and retain its full proof on further withdrawal of unlisted inputs",
  {
    id: Schema.Literals(Object.keys(supports)),
    mask: through(63),
    next: through(63),
  },
  ({ id, mask, next }) => {
    const { n, ask } = rows[id];
    const kept = indices(n, mask);
    const winner = supports[id].find((xs) => xs.every((i) => kept.includes(i)));
    const actual = ask(kept);
    expect(actual.need).toEqual(winner ?? []);
    expect(actual.value.answer).toEqual(winner ? [{}] : []);
    if (!winner) {
      expect(actual.value.proof.proved).toBe(false);
      expect(actual.value.why.absent).toEqual(goal);
      expect(actual.value.why.because).toHaveLength(supports[id].length);
      return;
    }
    const facts = winner.map(flag);
    const proof = {
      fact: goal,
      rule: ["rule", goal, ...facts],
      because: facts.map((fact) => ({ fact, given: true })),
    };
    expect(actual.value.proof).toEqual({ proved: true, facts, proof });
    expect(actual.value.why).toEqual(proof);
    const less = kept.filter((i) => winner.includes(i) || next & (1 << i));
    expect(ask(less)).toEqual(actual);
  },
  options
);

it.prop(
  "the negative rule needs an absent fact for priority and the nested query reads a fact omitted by proof/facts",
  { mask: through(3) },
  ({ mask }) => {
    const kept = indices(2, mask);
    const negative = rows.negative.ask(kept);
    const hidden = rows.hidden.ask(kept);
    expect(negative.value.proof.proved).toBe(kept.includes(0));
    expect(negative.need).toEqual(kept.filter((i) => i === 0));
    if (negative.value.proof.proved) {
      expect(negative.value.proof.assumptions ?? []).toEqual(
        kept.includes(1) ? [] : [flag(1)]
      );
    }
    expect(hidden.value.proof.proved).toBe(mask === 3);
    expect(hidden.need).toEqual(mask === 3 ? [0] : []);
    expect(report.observations).toEqual({
      worlds: 112,
      proved: 85,
      previews: 105,
      restored: 105,
      priorValid: 45,
    });
  },
  options
);

it.prop(
  "the listed facts and query result alone lose failure details and evidence order",
  {
    example: Schema.Literals([
      "negative",
      "failure",
      "order",
      "priority",
      "hidden",
    ]),
    reverse: Schema.Boolean,
  },
  ({ example, reverse }) => {
    const pair = report.examples[example];
    const [a, b] = reverse ? pair.toReversed() : pair;
    expect(a.value.proof).not.toEqual(b.value.proof);
    expect(a.value.why).not.toEqual(b.value.why);
    if (example === "hidden") {
      expect(a.value.answer).not.toEqual(b.value.answer);
      return;
    }
    expect(a.value.answer).toEqual(b.value.answer);
    if (example === "priority") {
      expect(a.need).not.toEqual(b.need);
    } else {
      expect(a.need).toEqual(b.need);
    }
  },
  options
);

it.prop(
  "the same selected proof can cross a public step limit as other singleton rules become enabled",
  { single: Schema.Boolean, maxSteps: through(12) },
  ({ single, maxSteps }) => {
    const { all, single: one } = report.work;
    expect(report.metrics.work).toBe(true);
    expect(all.reply).toEqual(one.reply);
    expect(all.steps).toEqual({ view: 10, answer: 2, proof: 8, why: 8 });
    expect(one.steps).toEqual({ view: 6, answer: 2, proof: 3, why: 3 });
    const { retained, steps, reply } = single ? one : all;
    const s = createSession();
    s.evalSync([
      "begin",
      ["relation", "flag", ["id"]],
      ["relation", "ok", ["id"]],
      ["fact", ...all.retained.map(flag)],
      ...all.retained.map((i) => ["rule", goal, flag(i)]),
    ]);
    if (single) {
      s.evalSync([
        "retract",
        ...all.retained.filter((i) => !retained.includes(i)).map(flag),
      ]);
    }
    const ask = () =>
      s.evalSync(["proof/prove", goal], { limits: { maxSteps } });
    if (maxSteps >= steps.proof) {
      expect(ask()).toEqual(reply.value.proof);
    } else {
      expect(ask).toThrow(
        expect.objectContaining({
          _tag: "ResourceLimitError",
          limit: "steps",
          limitValue: maxSteps,
          actual: maxSteps + 1,
        })
      );
    }
  },
  options
);

it.prop(
  "duplicate, descending or unknown retained indices cannot silently change the tested world",
  { id: Schema.Literals(Object.keys(rows)), index: through(5) },
  ({ id, index }) => {
    const { ask, n } = rows[id];
    const i = index % n;
    expect(() => ask([i, i])).toThrow();
    expect(() => ask([n - 1, 0])).toThrow();
    expect(() => ask([n + index])).toThrow();
  },
  options
);
