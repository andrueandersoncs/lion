import closure from "./families.json" with { type: "json" };
import type { Cuts } from "./families.ts";
import type { Domain } from "./lineage.ts";
import { type Runtime, requireCondition } from "./runtime.ts";

interface Optimum {
  cost: number;
  root: number;
}
// Positive prices force every skipped variable low on a minimum assignment.
// Keep ALL ties. Choosing one set before checking order loses the first plan.
function cheapest({ d, costs }: Domain) {
  const cache = new Map<number, Optimum>([
    [0, { root: 0, cost: Number.POSITIVE_INFINITY }],
    [1, { root: 1, cost: 0 }],
  ]);
  function suffix(x: number, start: number): Optimum {
    if (x === 0) {
      return { root: 0, cost: Number.POSITIVE_INFINITY };
    }
    const { root, cost } = minimum(x);
    let result = root;
    for (let i = Math.min(costs.length, d.read(x)[0]) - 1; i >= start; i--) {
      d.tick();
      result = d.branch(i, result, 0);
    }
    return { root: result, cost };
  }
  function minimum(x: number): Optimum {
    const old = cache.get(x);
    if (old) {
      return old;
    }
    const [i, l, h] = d.read(x);
    const price = costs[i];
    requireCondition(price, "Missing edit cost");
    const low = suffix(l, i + 1);
    const high = suffix(h, i + 1);
    const cost = Math.min(low.cost, high.cost + price);
    const root = d.branch(
      i,
      cost === low.cost ? low.root : 0,
      cost === high.cost + price ? high.root : 0
    );
    const answer = { root, cost };
    cache.set(x, answer);
    return answer;
  }
  return (id: number) => suffix(id, 0).root;
}
interface Solution {
  readonly backward: number;
  readonly best: number;
  readonly forward: number;
}
function first({ d, bits }: Domain, { best, backward }: Solution) {
  if (!best) {
    return null;
  }
  const used = new Set<number>();
  while (!d.contains(best, used)) {
    const found = bits.some((i) => {
      if (used.has(i)) {
        return false;
      }
      used.add(i);
      if (d.contains(backward, used)) {
        return true;
      }
      used.delete(i);
      return false;
    });
    requireCondition(found, "No winning continuation");
  }
  return [...used].map((i) => bits.indexOf(i));
}
export function optimize(
  runtime: Runtime,
  domain: Domain
): { cuts: Cuts; path: number[] | null } {
  const { d, costs, safe, goal } = domain;
  let start = 1;
  for (let i = costs.length - 1; i >= 0; i--) {
    start = d.branch(i, start, 0);
  }
  const answer = runtime.evaluate(
    [closure, start, safe, goal, "grow", "intersect", "optima", "subsets"],
    {
      grow: (x: number, forward: boolean) => d.expand(x, forward),
      intersect: (x: number, y: number) => d.and(x, y),
      optima: cheapest(domain),
      subsets: (x: number) => d.expand(x, false, true),
    }
  ) as Solution;
  return {
    cuts: d.encode(answer.forward, answer.backward),
    path: first(domain, answer),
  };
}
