/** Every 3-bit objective × every safe-at-root mask × three cost profiles.
 * Then generate independent 4/5-action relational worlds and compare full
 * results with the original ordered Lion solver, including intermediate evidence. */
import { strict as ensure } from "node:assert/strict";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { Families } from "../../../packages/core/src/modules/planning/families.ts";
import { createPlanner } from "../../../packages/core/src/modules/planning/make-true.ts";
import { optimize } from "../../../packages/core/src/modules/planning/optimize.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import type { MakeTrueProblem } from "../../../packages/core/src/modules/planning/world.ts";

const runtime = runtimeFor(() => safeStdlib);
const { makeTrue, exhaustive, verifyChange } = createPlanner(runtime);
const tally = { worlds: 0, changed: 0, already: 0, impossible: 0 };
const holds = (table: number, state: number) => (table & (1 << state)) !== 0;
function expected(goal: number, safe: number, costs: number[]) {
  let best = Number.POSITIVE_INFINITY;
  let result: number[] | null = null;
  function run(state: number, path: number[], cost: number) {
    if (!holds(safe, state)) {
      return;
    }
    if (holds(goal, state) && cost < best) {
      result = path;
      best = cost;
    }
    for (const [i, price] of costs.entries()) {
      if (!(state & (1 << i))) {
        run(state | (1 << i), [...path, i], cost + price);
      }
    }
  }
  run(0, [], 0);
  return result;
}
for (const costs of [
  [1, 1, 1],
  [3, 1, 2],
  [1, 2, 3],
]) {
  for (let safe = 1; safe < 256; safe += 2) {
    const d = new Families(runtime.charge);
    function compile(table: number, s = 0, i = 0): number {
      return i === 3
        ? Number(holds(table, s))
        : d.branch(
            i,
            compile(table, s, i + 1),
            compile(table, s | (1 << i), i + 1)
          );
    }
    for (let goal = 0; goal < 256; goal++) {
      const domain = {
        d,
        costs,
        bits: [0, 1, 2],
        goal: compile(goal),
        safe: compile(safe),
      };
      const answer = optimize(runtime, domain);
      ensure.deepEqual(
        answer.path,
        expected(goal, safe, costs),
        JSON.stringify({ goal, safe, costs })
      );
      tally.worlds++;
      tally[
        answer.path === null
          ? "impossible"
          : answer.path.length
            ? "changed"
            : "already"
      ]++;
    }
  }
}
ensure.equal(tally.worlds, 256 * 128 * 3);
console.log(JSON.stringify(tally));
const seed = 0x5_39_df_13;
let state = seed;
const rand = (n: number) => {
  state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
  return Math.floor((n * state) / 2 ** 32);
};
const stats = {
  seed,
  worlds: 0,
  impossible: 0,
  changed: 0,
  already: 0,
  prefixes: 0,
  edits: 0,
};
for (let i = 0; i < 96; i++) {
  const n = 4 + (i % 2);
  const edits = Array.from({ length: n }, (_, j) => ({
    id: String(j),
    cost: 1 + rand(6),
    edit: rand(2)
      ? (["fact", ["bit", j]] as const)
      : (["retract", ["bit", j]] as const),
  }));
  const rows = edits.flatMap((a) =>
    a.edit[0] === "retract" ? [a.edit[1]] : []
  );
  const base = edits.reduce(
    (mask, a, j) => mask | (Number(a.edit[0] === "retract") << j),
    0
  );
  const rules = (name: string) => {
    const forms: unknown[] = [];
    for (let mask = 0; mask < 1 << n; mask++) {
      if (
        (name === "blocked" && mask === base) ||
        rand(100) > (name === "blocked" ? 35 : 15)
      ) {
        continue;
      }
      forms.push([
        "rule",
        [name, 1],
        ...edits.map((a, j) =>
          mask & (1 << j) ? a.edit[1] : ["not", a.edit[1]]
        ),
      ]);
    }
    return forms;
  };
  const input: MakeTrueProblem = {
    actions: edits,
    goal: ["hit", 1],
    revision: String(i),
    budget: 2048,
    program: [
      "begin",
      ...["hit", "bit", "blocked"].map((x) => ["relation", x, ["i"]]),
      ...(rows.length ? [["fact", ...rows]] : []),
      ...rules("hit"),
      ...rules("blocked"),
    ],
    preserve: [{ atom: ["blocked", 1], holds: false }],
  };
  const q = makeTrue(input);
  const ref = exhaustive(input);
  ensure(q.coverage?.cuts);
  ensure.equal(verifyChange(input, q), true);
  ensure.equal(verifyChange(input, ref), true);
  ensure.notEqual(ref.status, "incomplete");
  ensure.equal(q.cost, ref.cost);
  ensure.equal(q.status, ref.status);
  ensure.deepEqual(q.witness, ref.witness);
  stats.worlds++;
  stats[ref.cost === null ? "impossible" : ref.cost ? "changed" : "already"]++;
  stats.prefixes += ref.visits.length;
  stats.edits += q.witness?.steps.length ?? 0;
}
console.log(JSON.stringify(stats));
