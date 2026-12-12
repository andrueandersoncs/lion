/** Finite change synthesis. Lion searches ordered prefixes or families. The checker replays real writes. */

import { ResourceLimitError } from "@/errors/evaluation";
import { checkCuts } from "./check-cuts.ts";
import { certifySet } from "./coverage.ts";
import { type Cuts, supported, UnsupportedFamily } from "./families.ts";
import { lineage } from "./lineage.ts";
import search from "./make-true.json" with { type: "json" };
import { optimize } from "./optimize.ts";
import {
  digest,
  equal,
  plainCopy,
  type Runtime,
  requireCondition,
} from "./runtime.ts";
import {
  at,
  type MakeTrueProblem,
  type Outcome,
  prepareWorld,
  validateProblem,
} from "./world.ts";

type Path = readonly number[];
type Visit = Outcome & { readonly path: Path };
interface Result {
  readonly cut: boolean;
  readonly path: Path | null;
  readonly price: number | null;
  readonly visited: number;
}
export interface ChangeProposal {
  readonly basis: string;
  readonly cost: number | null;
  readonly coverage: {
    readonly cuts?: Cuts;
    readonly proved: boolean;
    readonly valid: boolean;
    readonly obligations: number;
    readonly proof: unknown;
  } | null;
  readonly digest: string;
  readonly revision: string;
  readonly status: "optimal" | "impossible" | "incomplete";
  readonly visits: readonly Visit[];
  readonly witness: Omit<
    ReturnType<ReturnType<typeof prepareWorld>["replay"]>,
    "snapshot"
  > | null;
}
const price = (p: MakeTrueProblem, path: Path) =>
  path.reduce((sum, i) => sum + at(p, i).cost, 0);
const certify = (
  runtime: Runtime,
  p: MakeTrueProblem,
  visits: readonly Visit[],
  best: number | null
) => {
  // An optimum only needs exclusion of strictly cheaper paths. Every extension costs more.
  // The root is required even for a zero-cost solution or an empty action domain.
  const required = ["root"];
  const visited: string[] = [];
  for (const v of visits) {
    const key = ["root", ...v.path].join(",");
    const cost = price(p, v.path);
    if (v.path.length === 0 || best === null || cost < best) {
      visited.push(key);
    }
    if (v.state === "open") {
      for (const [i, a] of p.actions.entries()) {
        if (!v.path.includes(i) && (best === null || cost + a.cost < best)) {
          required.push(`${key},${i}`);
        }
      }
    }
  }
  return certifySet(runtime, required, visited);
};
/** A second traversal uses an explicit stack, no calls to Lion's search function and no trusted verdicts. */
const reconstruct = (
  p: MakeTrueProblem,
  world: ReturnType<typeof prepareWorld>,
  visits: readonly Visit[]
): Result => {
  let best: number | null = null;
  let selected: Path | null = null;
  const pending: number[][] = [[]];
  let visited = 0;
  while (pending.length) {
    const candidate = pending.pop();
    requireCondition(candidate, "Missing path");
    const cost = price(p, candidate);
    if (best !== null && cost >= best) {
      continue;
    }
    if (visited === p.budget) {
      requireCondition(
        visited === visits.length,
        "Unexpected evidence beyond budget"
      );
      return { price: best, path: selected, visited, cut: true };
    }
    const v = { path: candidate, ...world.checkPrefix(candidate) };
    requireCondition(
      equal(v, visits[visited]),
      "Missing or incorrect prefix evidence"
    );
    visited++;
    if (v.state === "goal") {
      best = cost;
      selected = candidate;
    } else if (v.state === "open") {
      for (let i = p.actions.length - 1; i >= 0; i--) {
        if (!candidate.includes(i)) {
          pending.push([...candidate, i]);
        }
      }
    }
  }
  requireCondition(visited === visits.length, "Unreachable search evidence");
  return { price: best, path: selected, visited, cut: false };
};
const present = (
  runtime: Runtime,
  world: ReturnType<typeof prepareWorld>,
  p: MakeTrueProblem,
  r: Result,
  visits: readonly Visit[],
  family?: ReturnType<typeof checkCuts>
): ChangeProposal => {
  let witness: ChangeProposal["witness"] = null;
  if (r.path !== null) {
    const { snapshot: _, ...checked } = world.replay(r.path);
    witness = checked;
  }
  const result = {
    revision: p.revision,
    basis: digest(p),
    status: r.cut ? "incomplete" : r.path === null ? "impossible" : "optimal",
    cost: r.price,
    witness,
    visits,
    coverage: r.cut
      ? null
      : (family?.coverage ?? certify(runtime, p, visits, r.price)),
  } as const;
  // Normalize the wire representation so round-tripped proposals have the same meaning.
  return JSON.parse(
    JSON.stringify({ ...result, digest: digest(result) })
  ) as ChangeProposal;
};
type World = ReturnType<typeof prepareWorld>;
function model(runtime: Runtime, p: MakeTrueProblem, world: World) {
  const { database, probeName } = world.symbolic();
  return lineage(runtime, p, database, probeName);
}
function withCuts(
  runtime: Runtime,
  p: MakeTrueProblem,
  world: World,
  cuts: Cuts,
  path: Path | null
) {
  requireCondition(
    path === null || Array.isArray(path),
    "Missing certified path"
  );
  const length = path?.length ?? 0;
  supported(length < p.budget);
  const family = checkCuts(runtime, model(runtime, p, world), cuts, path);
  const visits: Visit[] = Array.from({ length: length + 1 }, (_, i) => ({
    path: path?.slice(0, i) ?? [],
    failed: -1,
    state: path && i === length ? "goal" : "open",
  }));
  const answer = {
    path,
    cut: false,
    price: family.cost,
    visited: visits.length,
  };
  return present(runtime, world, p, answer, visits, family);
}
export const createPlanner = (runtime: Runtime) => {
  const enumerate = (p: MakeTrueProblem, world: World) => {
    const visits: Visit[] = [];
    const assess = (path: Path) => {
      const v = { path, ...world.measurePath(path) };
      visits.push(v);
      return v.state;
    };
    const answer = runtime.evaluate(
      [search, ["quote", p.actions.map((a) => a.cost)], p.budget, "assess"],
      { assess }
    ) as Result;
    requireCondition(
      equal(answer, reconstruct(p, world, visits)),
      "Search disagrees with replay"
    );
    return present(runtime, world, p, answer, visits);
  };
  const makeTrue = (input: MakeTrueProblem): ChangeProposal => {
    const p = plainCopy(input);
    validateProblem(p);
    const world = prepareWorld(runtime, p);
    // At most 16 ordered prefixes for three actions. Preserve the detailed
    // trace there, and use the same reference solver for unsupported worlds.
    if (p.actions.length > 3 && p.budget) {
      try {
        const { cuts, path } = optimize(runtime, model(runtime, p, world));
        return withCuts(runtime, p, world, cuts, path);
      } catch (error) {
        if (!(error instanceof UnsupportedFamily)) {
          throw error;
        }
      }
    }
    return enumerate(p, world);
  };
  const exhaustive = (input: MakeTrueProblem) => {
    const p = plainCopy(input);
    validateProblem(p);
    return enumerate(p, prepareWorld(runtime, p));
  };
  // Reconstruct on private wire copies. Never call methods on submitted steps or take a
  // path, verdict or approval digest from them after comparison.
  const check = (input: MakeTrueProblem, submitted: ChangeProposal) => {
    const current = plainCopy(input);
    const proposal = plainCopy(submitted);
    validateProblem(current);
    requireCondition(proposal.basis === digest(current), "Stale basis");
    requireCondition(
      Array.isArray(proposal.visits),
      "Expected an array of visits"
    );
    const world = prepareWorld(runtime, current);
    const cuts = proposal.coverage?.cuts;
    if (cuts !== undefined) {
      const path =
        proposal.witness === null ? null : proposal.visits.at(-1)?.path;
      requireCondition(path !== undefined, "Missing winning prefix");
      const expected = withCuts(runtime, current, world, cuts, path);
      requireCondition(equal(proposal, expected), "Certificate mismatch");
      return { world, expected, path };
    }
    const result = reconstruct(current, world, proposal.visits);
    const expected = present(runtime, world, current, result, proposal.visits);
    requireCondition(equal(proposal, expected), "Evidence mismatch");
    return { world, expected, path: result.path };
  };
  /** Verify against a fresh problem including its revision, rules, facts, allowed edits, costs and budget. */
  const verifyChange = (
    current: MakeTrueProblem,
    proposal: ChangeProposal
  ): boolean => {
    try {
      check(current, proposal);
      return true;
    } catch (error) {
      if (error instanceof ResourceLimitError) {
        throw error;
      }
      return false;
    }
  };
  /** Approval authorizes producing a new isolated Lion snapshot only. The source and external systems are never mutated. */
  const approveChange = (
    current: MakeTrueProblem,
    proposal: ChangeProposal,
    approvedDigest: string
  ): readonly unknown[] => {
    const checked = check(current, proposal);
    requireCondition(
      checked.expected.status === "optimal" &&
        approvedDigest === checked.expected.digest &&
        checked.path !== null,
      "Only a current, verified optimum with matching approval can be replayed"
    );
    return checked.world.replay(checked.path).snapshot;
  };

  return { makeTrue, verifyChange, approveChange, exhaustive };
};
