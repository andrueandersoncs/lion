import { isDeepStrictEqual } from "node:util";
import {
  type ChangeProposal,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "./lion-planner.ts";
import { loadFactoryDb, queryDb } from "./lion-runtime.ts";
import { digest, requireCondition } from "./plan-world.ts";

export const checkDispatch = (
  id: number | undefined,
  selected: readonly number[]
) => {
  requireCondition(
    isDeepStrictEqual(selected, id === undefined ? [] : [id]),
    "Invalid dispatch set"
  );
};
export const reservation = (problem: MakeTrueProblem, q: ChangeProposal) => {
  requireCondition(verifyChange(problem, q), "Invalid reservation evidence");
  requireCondition(q.status === "optimal", "Reservation is not optimal");
  const id = q.witness?.steps[0]?.action.edit[1][1];
  requireCondition(typeof id === "number", "Missing worker assignment");
  requireCondition(q.cost !== null, "Missing reservation cost");
  return { id, cost: q.cost };
};
// A single reservation satisfies the goal. Disjoint batches therefore compose by minimum,
// in source order on ties. No candidate is silently dropped at the planner's action bound.
export const planDispatch = (
  base: unknown[],
  rows: readonly { priority: number; findingKey: string }[],
  running: number,
  limit: number
) => {
  const ready = new Set(
    queryDb(loadFactoryDb(base), ["ready", "?i", "?p"]).map(
      (r) => r.i as number
    )
  );
  const actions = rows.flatMap((r, i) =>
    ready.has(i)
      ? [
          {
            id: r.findingKey,
            cost: r.priority + 1,
            edit: ["fact", ["reserve", i]] as const,
          },
        ]
      : []
  );
  const program = [
    ...base,
    ["rel", "reserve", ["quote", ["any"]]],
    ["rel", "scheduled", ["quote", ["any"]]],
    [
      "rule",
      "r_scheduled",
      ["scheduled", 1],
      ["reserve", "?i"],
      ["ready", "?i", "?p"],
    ],
  ];
  const revision = digest({ rows, running, limit });
  const batches: string[] = [];
  let best: { id: number; cost: number } | undefined;
  for (let i = 0; i < actions.length; i += 48) {
    const batch = actions.slice(i, i + 48);
    const problem: MakeTrueProblem = {
      revision,
      program,
      actions: batch,
      budget: batch.length + 1,
      preserve: [],
      goal: ["scheduled", 1],
    };
    const q = makeTrue(problem);
    const candidate = reservation(problem, q);
    batches.push(q.digest);
    if (!best || candidate.cost < best.cost) {
      best = candidate;
    }
  }
  return best
    ? { ...best, eligible: actions.length, batches, digest: digest(batches) }
    : null;
};
