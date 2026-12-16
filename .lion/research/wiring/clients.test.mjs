import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { clients, inspect, probe, rule } from "./clients.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const policies = ["repeated", "free", "distinct"];
const policy = Schema.Literals(policies);
const cache = new Map();

// Six permutations, three meanings, and two price schedules. With the second
// schedule, different policies can cost the same and select different actions.
it.prop(
  "the selected occurrence, remaining proof, plan and replay track the policy under permutations and price ties",
  {
    policy,
    first: Schema.Literals([0, 1, 2]),
    reverse: Schema.Boolean,
    tie: Schema.Boolean,
  },
  ({ policy, first, reverse, tie }) => {
    const order = [first, (first + 1) % 3, (first + 2) % 3];
    if (reverse) {
      order.reverse();
    }
    const prices = tie ? [1, 1, 2, 1] : [1, 3, 5, 7];
    const key = JSON.stringify([policy, order, prices]);
    if (!cache.has(key)) {
      cache.set(key, probe(policy, order, prices));
    }
    const r = cache.get(key);
    expect(inspect(r)).toEqual({
      answers: true,
      evidence: true,
      preview: true,
      restored: true,
      ordered: true,
      family: true,
      verified: true,
      replayed: true,
      priorGap: true,
    });
    const repeated = policy === "repeated",
      distinct = policy === "distinct";
    expect(r.before.proof.facts[0][4]).toBe(repeated ? 20 : 30);
    expect(r.preview.proof.facts?.[0]?.[4]).toBe(
      distinct ? undefined : repeated ? 10 : 20
    );
    for (const p of [r.ordered, r.family]) {
      expect(p.price).toBe(
        tie ? (policy === "free" ? 4 : 2) : repeated ? 4 : distinct ? 5 : 9
      );
      expect(p.path.toSorted()).toEqual(
        repeated ? ["10", "20"] : distinct ? ["30"] : ["10", "20", "30"]
      );
    }
    const patched = inspect({
      ...r,
      before: {
        ...r.before,
        why: { ...r.before.why, rule: rule(repeated ? "free" : "repeated") },
      },
      family: { ...r.family, path: distinct ? ["10", "20"] : ["30"] },
      ordered: { ...r.ordered, verify: false },
    });
    expect(patched.answers).toBe(true);
    expect(patched.evidence).toBe(false);
    expect(patched.family).toBe(false);
    expect(patched.verified).toBe(false);
    const replay = inspect({
      ...r,
      ordered: { ...r.ordered, replay: { ...r.ordered.replay, other: [] } },
    });
    expect(replay.verified).toBe(true);
    expect(replay.replayed).toBe(false);
  },
  options
);

let baseline;
it.prop(
  "a proof survives reordering but not transfer to another rule with the same ground answer",
  { source: policy, target: policy },
  ({ source, target }) => {
    baseline ??= clients();
    const i = policies.indexOf(source),
      j = policies.indexOf(target);
    expect(baseline.metrics.stable).toBe(true);
    expect(baseline.cases[i].answer).toEqual(baseline.cases[3 + j].answer);
    expect(baseline.transfers[j][i]).toBe(source === target);
    if (source !== "repeated" && target !== "repeated") {
      expect(baseline.cases[i].why.because[0]).toEqual(
        baseline.cases[3 + j].why.because[0]
      );
    }
  },
  options
);
