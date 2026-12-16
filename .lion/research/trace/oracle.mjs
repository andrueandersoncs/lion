// GF.TRACE. The unmet obligations at a prefix of the transcript are
// completely determined by that transcript. No search stack, recursive
// calls, solver imports or native verifier verdicts in the reference.
import { evalLionSync, safeStdlib } from "@lionlang/core";
import search from "../../../packages/core/src/modules/planning/make-true.json" with {
  type: "json",
};

const states = ["open", "blocked", "goal"];
const ids = [[], [0], [0, 1], [1], [1, 0]];
const key = (path) => ["root", ...path].join(",");
export function* tables() {
  for (let code = 0; code < 3 ** ids.length; code++) {
    const outcomes = new Map(
      ids.map((path, i) => [key(path), states[Math.floor(code / 3 ** i) % 3]])
    );
    const assess = (path) => {
      const state = outcomes.get(key(path));
      if (!state) {
        throw new RangeError("Not a simple two-action prefix");
      }
      return { state, failed: state === "blocked" ? 0 : -1 };
    };
    for (const a of [1, 2]) {
      for (const b of [1, 2]) {
        for (let budget = 0; budget <= 5; budget++) {
          yield { costs: [a, b], budget, assess };
        }
      }
    }
  }
}
function lexical(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return a.length - b.length;
}

// With positive action prices, a completed run contains the entire
// reachable strict sublevel set of the final optimum, and always the
// root. Requirements appear in parent visit order, then action order.
function coverage(paths) {
  const byParent = paths
    .slice(1)
    .sort(
      (a, b) => lexical(a.slice(0, -1), b.slice(0, -1)) || a.at(-1) - b.at(-1)
    );
  return { required: ["root", ...byParent.map(key)], visited: paths.map(key) };
}

export function oracle(costs, budget, assess) {
  if (
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    !Array.isArray(costs) ||
    Array.from(costs).some((x) => !Number.isSafeInteger(x) || x <= 0) ||
    !Number.isSafeInteger(costs.reduce((s, x) => s + x, 0))
  ) {
    throw new RangeError(
      "Expected a finite budget and positive safe action costs"
    );
  }
  const price = (path) => path.reduce((s, i) => s + costs[i], 0);
  const visits = [];
  const frontier = [[]];
  for (;;) {
    const winners = visits.filter((v) => v.state === "goal").map((v) => v.path);
    // Stable sorting chooses the earliest assessed winner among ties.
    const best = winners.sort((a, b) => price(a) - price(b))[0];
    const minimum = best === undefined ? null : price(best);
    const cheaper = (p) => minimum === null || price(p) < minimum;
    const next = frontier.filter(cheaper).sort(lexical)[0];
    if (next === undefined || visits.length === budget) {
      const cut = next !== undefined;
      return {
        result: {
          price: minimum,
          path: best ?? null,
          visited: visits.length,
          cut,
        },
        visits,
        coverage: cut
          ? null
          : coverage(
              visits
                .map((v) => v.path)
                .filter((p) => p.length === 0 || cheaper(p))
            ),
      };
    }
    frontier.splice(frontier.indexOf(next), 1);
    const row = assess(next);
    if (!states.includes(row.state)) {
      throw new TypeError("Unknown verdict");
    }
    visits.push({ path: next, ...row });
    if (row.state === "open") {
      for (const i of costs.keys()) {
        if (!next.includes(i)) {
          frontier.push([...next, i]);
        }
      }
    }
  }
}

export function native(costs, budget, assess) {
  const visits = [];
  const evaluate = (path) => {
    const outcome = assess(path);
    visits.push({ path, ...outcome });
    return outcome.state;
  };
  const result = evalLionSync([search, ["quote", costs], budget, "assess"], {
    environment: { ...safeStdlib, assess: evaluate },
  });
  return { result, visits };
}
