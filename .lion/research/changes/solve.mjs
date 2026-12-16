// A successful leaf covers its extensions for the purpose of finding the
// cheapest solutions. Other nodes name a necessary choice and all its arms.
import { one, run } from "../requests/kernel.mjs";
import { question } from "../requests/questions.mjs";
import { observe } from "./reads.mjs";

const scalar = (x) =>
  x === null ||
  typeof x === "boolean" ||
  typeof x === "string" ||
  Number.isSafeInteger(x);
const key = (x) => JSON.stringify(x);
const sorted = (ids) => ids.toSorted((a, b) => a - b);
const demand = (ok) => {
  if (!ok) {
    throw new Error("Invalid problem or evidence");
  }
};
const variable = (x) => typeof x === "string" && x.startsWith("?");
const same = (a, b) => key(a) === key(b);

// Closed data only. The syntax check is the monotonicity boundary. It
// excludes negative goals, callbacks, and precomputed relations with no
// evidence. A slot is the index of a ground input fact in the fixed basis.
export function compile(p) {
  if (Object.hasOwn(p, "program")) {
    demand(same(Object.keys(p).sort(), ["initial", "program"]));
    return observe(p);
  }
  demand(same(Object.keys(p).sort(), ["columns", "facts", "goal"]));
  const { columns, facts, goal } = p;
  demand(columns && typeof columns === "object" && !Array.isArray(columns));
  demand(
    Object.entries(columns).every(
      ([name, n]) => name.length > 0 && Number.isSafeInteger(n) && n >= 0
    )
  );
  demand(Array.isArray(facts) && [...facts].every(Array.isArray));
  const arity = new Map(Object.entries(columns));
  const id = new Map();
  const tag = (name, args) => {
    demand(
      typeof name === "string" &&
        arity.get(name) === args.length &&
        args.every(scalar)
    );
    demand(!["and", "or", "exists", "not"].includes(name));
  };
  for (const [i, [name, ...args]] of facts.entries()) {
    tag(name, args);
    demand(!args.some(variable));
    const k = key([name, ...args]);
    demand(!id.has(k));
    id.set(k, i);
  }
  function valid(t) {
    if (typeof t === "boolean") {
      return;
    }
    demand(Array.isArray(t));
    const [op, ...args] = t;
    if (op === "and" || op === "or") {
      args.forEach(valid);
    } else if (op === "exists") {
      demand(
        args.length === 2 && Array.isArray(args[0]) && args[0].every(variable)
      );
      valid(args[1]);
    } else {
      tag(op, args);
    }
  }
  valid(goal);
  const read = question(goal);
  function probe(include) {
    const world = new Map(
      Array.from(arity, ([name, n]) => [name, { arity: n, rows: new Map() }])
    );
    for (const [i, [name, ...args]] of facts.entries()) {
      if (include(i)) {
        world.get(name).rows.set(i, args);
      }
    }
    const answer = one(run(read, world))[0];
    if (!answer) {
      return null;
    }
    return sorted([...new Set(answer.path.map((x) => id.get(key(x))))]);
  }
  return { probe, count: facts.length };
}

export function search(problem, budget = Number.POSITIVE_INFINITY) {
  demand(
    budget === Number.POSITIVE_INFINITY ||
      (Number.isSafeInteger(budget) && budget >= 0)
  );
  const { probe } = compile(problem);
  let visits = 0;
  const plans = new Map();
  let complete = true;
  const visit = (removed) => {
    if (visits >= budget) {
      complete = false;
      return { pending: true };
    }
    visits++;
    const support = probe((i) => !removed.includes(i));
    if (support === null) {
      const plan = sorted(removed);
      plans.set(key(plan), plan);
      return { success: true };
    }
    return { support, children: support.map((i) => visit([...removed, i])) };
  };
  const tree = visit([]);
  const solutions = [...plans.values()];
  const cost = solutions.reduce(
    (n, x) => Math.min(n, x.length),
    Number.POSITIVE_INFINITY
  );
  const cuts = solutions.filter((x) => x.length === cost).sort();
  return {
    basis: key(problem),
    tree,
    visits,
    complete,
    ...(complete ? { cuts, cost: cuts.length ? cost : null } : {}),
  };
}

// Verify by asking the goal only about the offered support at an internal
// node, in addition to checking the selected support against the full basis.
// Recompute each success on the entire remaining basis. Reconstruct the
// minimum frontier in the checker and check the caller's result against it.
export function verify(problem, receipt) {
  try {
    const { probe, count } = compile(problem);
    demand(receipt.complete === true && receipt.basis === key(problem));
    demand(
      same(Object.keys(receipt).sort(), [
        "basis",
        "complete",
        "cost",
        "cuts",
        "tree",
        "visits",
      ])
    );
    const frontier = new Set();
    let price = null,
      nodes = 0;
    function check(node, removed) {
      nodes++;
      if (node.success === true) {
        demand(
          same(node, { success: true }) &&
            probe((i) => !removed.has(i)) === null
        );
        if (price === null || removed.size < price) {
          frontier.clear();
          price = removed.size;
        }
        if (price === removed.size) {
          frontier.add(key(sorted([...removed])));
        }
        return;
      }
      demand(
        Object.keys(node).length === 2 &&
          Object.hasOwn(node, "children") &&
          Object.hasOwn(node, "support")
      );
      const { children, support } = node;
      demand(
        Array.isArray(support) &&
          Array.isArray(children) &&
          children.length === support.length
      );
      const remaining = new Set(support);
      demand(remaining.size === support.length);
      for (const i of support) {
        demand(Number.isInteger(i) && i >= 0 && i < count && !removed.has(i));
      }
      demand(
        same(
          probe((i) => !removed.has(i)),
          support
        )
      );
      demand(probe((i) => remaining.has(i)) !== null);
      for (const [j, fact] of support.entries()) {
        check(children[j], new Set(removed).add(fact));
      }
    }
    check(receipt.tree, new Set());
    demand(nodes === receipt.visits && price === receipt.cost);
    demand(Array.isArray(receipt.cuts));
    const keys = Array.from(receipt.cuts, key);
    demand(
      keys.length === frontier.size &&
        new Set(keys).size === frontier.size &&
        keys.every((k) => frontier.has(k))
    );
    return true;
  } catch {
    return false;
  }
}
if (import.meta.main) {
  const problem = JSON.parse(process.argv[2]);
  const receipt = search(problem);
  console.log(JSON.stringify({ receipt, valid: verify(problem, receipt) }));
}
