/** Check inductive over-approximations, without running the Lion search, image
 * operation, tie selection or fixed points of the optimizer. */
import { certifySet } from "./coverage.ts";
import type { Cuts } from "./families.ts";
import type { Domain } from "./lineage.ts";
import { equal, type Runtime, requireCondition } from "./runtime.ts";

function lowerBound({ d, costs }: Domain, root: number) {
  const dist = new Map<number, number>([
    [0, Number.POSITIVE_INFINITY],
    [1, 0],
  ]);
  const visit = (x: number): number => {
    const cached = dist.get(x);
    if (cached !== undefined) {
      return cached;
    }
    const [i, l, h] = d.read(x);
    const price = costs[i];
    requireCondition(price, "Unpriced decision");
    const value = Math.min(visit(l), price + visit(h));
    dist.set(x, value);
    return value;
  };
  return visit(root);
}
function checkPath(
  { d, costs, goal, bits }: Domain,
  a: number,
  b: number,
  path: readonly number[]
) {
  const used = new Set<number>();
  let cost = 0;
  for (const index of path) {
    const i = bits[index];
    requireCondition(
      Number.isInteger(index) && i !== undefined,
      "Unknown path index"
    );
    const price = costs[i];
    requireCondition(
      Number.isInteger(i) && price && !used.has(i),
      "Invalid selected edit"
    );
    for (const j of bits.slice(0, index)) {
      if (used.has(j)) {
        continue;
      }
      used.add(j);
      requireCondition(!d.contains(b, used), "Earlier optimal continuation");
      used.delete(j);
    }
    used.add(i);
    requireCondition(
      d.contains(a, used) && d.contains(b, used),
      "Plan outside certificate"
    );
    cost += price;
  }
  requireCondition(d.contains(goal, used), "Certificate misses goal");
  return cost;
}
export function checkCuts(
  runtime: Runtime,
  model: Domain,
  cuts: Cuts,
  path: readonly number[] | null
) {
  const { d, safe, goal, costs } = model;
  const [a, b] = d.decode(cuts, costs.length);
  requireCondition(equal(d.encode(a, b), cuts), "Noncanonical cuts");
  const subset = (x: number, y: number) => d.and(x, d.not(y)) === 0;
  requireCondition(
    d.contains(a, new Set()) && subset(a, safe) && subset(b, a),
    "Invalid initial or unsafe cut"
  );
  // Pack successful obligations by index. The kernel checks exact masks,
  // so missing even one transition changes the proved claim.
  const full = "1".repeat(costs.length);
  const required = ["root", `after-${full}`, `before-${full}`, "bound", "ties"];
  const after = costs.map(() => 0);
  const before = costs.map(() => 0);
  for (const i of costs.keys()) {
    // A safe successor of A must belong to A. Any predecessor in A of
    // a possible winner in B must itself be in B.
    const from = d.fix(a, i, false);
    requireCondition(
      subset(d.and(from, d.fix(safe, i, true)), d.fix(a, i, true)),
      "Open forward cut"
    );
    after[i] = 1;
    requireCondition(
      subset(d.and(from, d.fix(b, i, true)), d.fix(b, i, false)),
      "Open backward cut"
    );
    before[i] = 1;
  }
  const candidates = d.and(goal, a);
  const best = lowerBound(model, candidates);
  const cost = path === null ? null : checkPath(model, a, b, path);
  requireCondition(
    best === (cost ?? Number.POSITIVE_INFINITY),
    "Incorrect optimum"
  );
  const checked = [
    "root",
    `after-${after.join("")}`,
    `before-${before.join("")}`,
    "bound",
  ];
  requireCondition(
    cost === null
      ? b === 0
      : lowerBound(model, d.and(candidates, d.not(b))) > cost,
    "Missing optimal tie"
  );
  checked.push("ties");
  return {
    cost,
    coverage: {
      ...certifySet(runtime, required, checked),
      obligations: 2 * costs.length + 3,
      cuts,
    },
  };
}
