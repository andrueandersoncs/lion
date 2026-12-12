/** Finite change synthesis. Lion searches. The checker enumerates prefixes independently and replays real writes. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { evalLionSync, safeStdlib } from "@lionlang/core";
import {
  at,
  checkPrefix,
  digest,
  type MakeTrueProblem,
  type Measurement,
  measurePath,
  replay,
  requireCondition,
  validateProblem,
} from "./plan-world.ts";

const load = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "lion", `${name}.json`), "utf8")
  ) as unknown[];
const search = load("make-true");
const coverage = load("plan-coverage");
type Path = readonly number[];
interface Visit {
  readonly failed: number;
  readonly path: Path;
  readonly state: Measurement["state"];
}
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
    readonly proved: boolean;
    readonly valid: boolean;
    readonly obligations: number;
    readonly proof: unknown;
  } | null;
  readonly digest: string;
  readonly revision: string;
  readonly status: "optimal" | "impossible" | "incomplete";
  readonly visits: readonly Visit[];
  readonly witness: Omit<ReturnType<typeof replay>, "snapshot"> | null;
}
const inspect = (p: MakeTrueProblem, path: Path): Visit => {
  const { state, failed } = measurePath(p, path);
  requireCondition(
    path.length > 0 || state !== "blocked",
    "Initial invariant violation"
  );
  return { path, state, failed };
};
const price = (p: MakeTrueProblem, path: Path) =>
  path.reduce((sum, i) => sum + at(p, i).cost, 0);
const certify = (
  p: MakeTrueProblem,
  visits: readonly Visit[],
  best: number | null
) => {
  // An optimum only needs exclusion of strictly cheaper paths. Every extension costs more.
  // The root is required even for a zero-cost solution or an empty action domain.
  const required: number[][] = [[-1, -1]];
  const visited: number[][] = [];
  const ids = new Map<string, number>();
  for (const [id, v] of visits.entries()) {
    const key = v.path.join(",");
    requireCondition(!ids.has(key), "Duplicate search prefix");
    ids.set(key, id);
    const cost = price(p, v.path);
    if (v.path.length === 0) {
      visited.push([-1, -1]);
    } else if (best === null || cost < best) {
      const parent = ids.get(v.path.slice(0, -1).join(","));
      const i = v.path.at(-1);
      requireCondition(
        parent !== undefined && i !== undefined,
        "Missing predecessor"
      );
      visited.push([parent, i]);
    }
    if (v.state === "open") {
      for (const [i, a] of p.actions.entries()) {
        if (!v.path.includes(i) && (best === null || cost + a.cost < best)) {
          required.push([id, i]);
        }
      }
    }
  }
  const result = evalLionSync([
    ...coverage,
    [
      "fact",
      ...required.map((e) => ["required", ...e]),
      ...visited.map((e) => ["visited", ...e]),
    ],
    ["define", "p", ["proof/prove", ["not", ["missing", "?p", "?a"]]]],
    {
      proved: ["object/get", "p", "proved", false],
      valid: [
        "and",
        ["not", ["object/get", "p", "vacuous", false]],
        ["object/has?", "p", "proof"],
        ["proof/valid?", ["object/get", "p", "proof"]],
      ],
      proof: ["object/get", "p", "proof", null],
      removed: [
        "assuming",
        ["retract", ["visited", -1, -1]],
        ["find", "?a", ["missing", -1, "?a"]],
      ],
    },
  ]) as { proved: boolean; valid: boolean; proof: unknown; removed: number[] };
  requireCondition(
    result.proved === true &&
      result.valid === true &&
      isDeepStrictEqual(result.removed, [-1]),
    "Incomplete search certificate"
  );
  return {
    proved: result.proved,
    valid: result.valid,
    obligations: required.length,
    proof: result.proof,
  };
};
/** A second traversal uses an explicit stack, no calls to Lion's search function and no trusted verdicts. */
const reconstruct = (p: MakeTrueProblem, visits: readonly Visit[]): Result => {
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
    const v = checkPrefix(p, candidate);
    requireCondition(
      isDeepStrictEqual(v, visits[visited]),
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
  p: MakeTrueProblem,
  r: Result,
  visits: readonly Visit[]
): ChangeProposal => {
  let witness: ChangeProposal["witness"] = null;
  if (r.path !== null) {
    const { snapshot: _, ...checked } = replay(p, r.path);
    witness = checked;
  }
  const result = {
    revision: p.revision,
    basis: digest(p),
    status: r.cut ? "incomplete" : r.path === null ? "impossible" : "optimal",
    cost: r.price,
    witness,
    visits,
    coverage: r.cut ? null : certify(p, visits, r.price),
  } as const;
  // Normalize the wire representation so round-tripped proposals have the same meaning.
  return JSON.parse(
    JSON.stringify({ ...result, digest: digest(result) })
  ) as ChangeProposal;
};
export const makeTrue = (p: MakeTrueProblem): ChangeProposal => {
  validateProblem(p);
  const visits: Visit[] = [];
  const assess = (path: Path) => {
    const v = inspect(p, path);
    visits.push(v);
    return v.state;
  };
  const answer = evalLionSync(
    [search, ["quote", p.actions.map((a) => a.cost)], p.budget, "assess"],
    { environment: { ...safeStdlib, assess } }
  ) as Result;
  requireCondition(
    isDeepStrictEqual(answer, reconstruct(p, visits)),
    "Search disagrees with replay"
  );
  return present(p, answer, visits);
};
/** Verify against a fresh problem including its revision, rules, facts, allowed edits, costs and budget. */
export const verifyChange = (
  current: MakeTrueProblem,
  proposal: ChangeProposal
): boolean => {
  try {
    validateProblem(current);
    if (proposal.basis !== digest(current)) {
      return false;
    }
    return isDeepStrictEqual(
      proposal,
      present(current, reconstruct(current, proposal.visits), proposal.visits)
    );
  } catch {
    return false;
  }
};
/** Approval authorizes producing a new isolated Lion snapshot only. The source and external systems are never mutated. */
export const approveChange = (
  current: MakeTrueProblem,
  proposal: ChangeProposal,
  approvedDigest: string
): ReturnType<typeof replay>["snapshot"] => {
  requireCondition(
    proposal.status === "optimal" &&
      approvedDigest === proposal.digest &&
      verifyChange(current, proposal),
    "Only a current, verified optimum with matching approval can be replayed"
  );
  const path = proposal.witness?.steps.map((step) =>
    current.actions.findIndex((a) => a.id === step.action.id)
  );
  requireCondition(path, "Missing replay witness");
  return replay(current, path).snapshot;
};
