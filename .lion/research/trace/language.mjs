// GF.TRACE. One policy interpreted in Lion syntax, an ordered trace
// recognizer and the final certificate's price and expansion questions.
import { certifySet } from "../../../packages/core/src/modules/planning/coverage.ts";
import {
  equal,
  requireCondition,
} from "../../../packages/core/src/modules/planning/runtime.ts";

const op =
  (name) =>
  (...args) => [name, ...args];
const syntax = {
  get: op("object/get"),
  same: op("="),
  none: op("value/null?"),
  and: op("and"),
  or: op("or"),
  not: op("not"),
  less: op("number/lessThan"),
  has: op("array/includes?"),
  literal: op("quote"),
  pick: (rows) => ["cond", ...rows],
};
const value = {
  get: (x, k) => x[k],
  same: (x, y) => x === y,
  none: (x) => x === null,
  and: (x, y) => x && y,
  or: (x, y) => x || y,
  not: (x) => !x,
  less: (x, y) => x < y,
  has: (xs, i) => xs.includes(i),
  literal: (x) => x,
  pick: (rows) => rows.find(([test]) => test)[1],
};

// All guard operands are total on the validated data. Only the chosen
// action can perform an assessment or issue an extension.
function outside(q, cost, best) {
  const price = q.get(best, "price");
  return q.and(q.not(q.none(price)), q.not(q.less(cost, price)));
}
function enter(q, cost, best, budget, out) {
  return q.pick([
    [q.get(best, "cut"), out.skip],
    [outside(q, cost, best), out.skip],
    [q.same(q.get(best, "visited"), budget), out.cut],
    ["else", out.ask],
  ]);
}
function leave(q, verdict, out) {
  return q.pick([
    [q.same(verdict, q.literal("goal")), out.win],
    [q.same(verdict, q.literal("blocked")), out.skip],
    ["else", out.open],
  ]);
}
const omit = (q, acc, path, i) => q.or(q.get(acc, "cut"), q.has(path, i));
const initial = () => ({ visited: 0, cut: false, price: null, path: null });

function emit(q) {
  const extend = q.pick([
    [omit(q, "acc", "path", "i"), "acc"],
    [
      "else",
      [
        "search",
        ["array/concat", "path", ["array/make", "i"]],
        ["number/add", "cost", ["array/at", "costs", "i"]],
        "acc",
      ],
    ],
  ]);
  const advance = leave(q, "verdict", {
    win: ["object/merge", "next", { price: "cost", path: "path" }],
    skip: "next",
    open: ["array/reduce", "actions", "next", ["lambda", ["acc", "i"], extend]],
  });
  const next = enter(q, "cost", "best", "budget", {
    skip: "best",
    cut: ["object/set", "best", "cut", true],
    ask: [
      "begin",
      ["define", "verdict", ["assess", "path"]],
      [
        "define",
        "next",
        [
          "object/set",
          "best",
          "visited",
          ["number/add", 1, q.get("best", "visited")],
        ],
      ],
      advance,
    ],
  });
  return [
    "lambda",
    ["costs", "budget", "assess"],
    [
      "begin",
      ["define", "actions", ["array/range", 0, ["array/length", "costs"]]],
      ["define", "search", ["lambda", ["path", "cost", "best"], next]],
      ["search", ["array/make"], 0, initial()],
    ],
  ];
}
export const search = emit(syntax);

const choices = { skip: 0, cut: 1, ask: 2, win: 3, open: 4 };
const price = (p, path) => path.reduce((n, i) => n + p.actions[i].cost, 0);
export function walk(p, assess) {
  const best = initial(),
    stack = [[]];
  while (stack.length) {
    const path = stack.pop(),
      cost = price(p, path);
    const action = enter(value, cost, best, p.budget, choices);
    if (action === choices.skip) {
      continue;
    }
    if (action === choices.cut) {
      best.cut = true;
      break;
    }
    const reply = leave(value, assess(path), choices);
    best.visited++;
    if (reply === choices.win) {
      best.price = cost;
      best.path = path;
    } else if (reply === choices.open) {
      for (let i = p.actions.length - 1; i >= 0; i--) {
        if (!omit(value, best, path, i)) {
          stack.push([...path, i]);
        }
      }
    }
  }
  return best;
}

export function obligations(p, visits, priceLimit) {
  const final = { price: priceLimit, cut: false },
    required = ["root"],
    visited = [];
  for (const { state, path } of visits) {
    const key = ["root", ...path].join(","),
      cost = price(p, path);
    if (!(path.length && outside(value, cost, final))) {
      visited.push(key);
    }
    if (leave(value, state, choices) === choices.open) {
      for (const [i, a] of p.actions.entries()) {
        if (
          !(omit(value, final, path, i) || outside(value, cost + a.cost, final))
        ) {
          required.push([key, i].join(","));
        }
      }
    }
  }
  return { required, visited };
}
export function certify(runtime, p, visits, limit) {
  const { required, visited } = obligations(p, visits, limit);
  return certifySet(runtime, required, visited);
}

function validate(p, world, visits, drive) {
  let index = 0;
  const result = drive(p, (path) => {
    const v = { path, ...world.checkPrefix(path) };
    requireCondition(
      equal(v, visits[index]),
      "Missing or incorrect prefix evidence"
    );
    index++;
    return v.state;
  });
  requireCondition(
    index === visits.length,
    result.cut
      ? "Unexpected evidence beyond budget"
      : "Unreachable search evidence"
  );
  return result;
}
export const reconstruct = (_runtime, p, world, visits) =>
  validate(p, world, visits, walk);
export const repeat = (runtime, p, world, visits) =>
  validate(p, world, visits, (input, assess) =>
    runtime.evaluate(
      [
        search,
        ["quote", input.actions.map((a) => a.cost)],
        input.budget,
        "assess",
      ],
      { assess }
    )
  );
