// GF.FAMILY fixtures, including the original scale/oracle.ts and scale/bench.ts
// streams. Allocate fresh inputs per call. No planner is involved in creation.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeTrue, verifyChange } from "@lionlang/core";
import { lionImportProblem } from "../../../packages/factory/src/plan-domains.ts";
import { analyzeTypeScriptCorpus } from "../../../packages/metrics/src/quality-analysis.ts";
import { listNonTestPackageTs } from "../../../packages/metrics/src/quality-inventory.ts";

const indices = (n) => Array.from({ length: n }, (_, i) => i);
const random = (initial) => {
  let seed = initial;
  return (n) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((n * seed) / 2 ** 32);
  };
};
const edit = (id, atom, cost = 1, operation = "fact") => ({
  id: String(id),
  cost,
  edit: [operation, atom],
});
export function seeded() {
  const rand = random(0x5_39_df_13);
  return indices(96).map((i) => {
    const n = 4 + (i % 2);
    const actions = indices(n).map((j) =>
      edit(j, ["bit", j], 1 + rand(6), rand(2) ? "fact" : "retract")
    );
    const rows = actions
      .filter((a) => a.edit[0] === "retract")
      .map((a) => a.edit[1]);
    const base = rows.reduce((mask, [, bit]) => mask | (1 << bit), 0);
    function rules(name) {
      const forms = [];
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
          ...actions.map((a, j) =>
            mask & (1 << j) ? a.edit[1] : ["not", a.edit[1]]
          ),
        ]);
      }
      return forms;
    }
    return {
      actions,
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
  });
}

const on = (i) => ["on", i];
const data = (n, goal) => ({
  revision: "v1",
  program: [
    "begin",
    ["relation", "on", ["id"]],
    ["relation", "node", ["id"]],
    ["fact", ...indices(n).map((i) => ["node", i])],
  ],
  goal,
  preserve: [],
  budget: 2048,
  actions: indices(n).map((i) => edit(i, on(i))),
});
const guard = (i, j) => ({
  atom: ["and", on(i), ["not", on(j)]],
  holds: false,
});
function weightedPath(n) {
  const rand = random(4321 + n);
  const vertices = indices(n);
  for (let i = n - 1; i > 0; i--) {
    const j = rand(i + 1);
    [vertices[i], vertices[j]] = [vertices[j], vertices[i]];
  }
  const p = data(n, [
    "and",
    ...indices(n - 1).map((i) => ["or", on(vertices[i]), on(vertices[i + 1])]),
  ]);
  return { ...p, actions: p.actions.map((a) => ({ ...a, cost: 1 + rand(7) })) };
}
export function scale() {
  return {
    required: data(256, [
      "forall",
      ["?i"],
      ["implies", ["node", "?i"], on("?i")],
    ]),
    reverse: {
      ...data(32, on(0)),
      preserve: indices(31).map((i) => guard(i, i + 1)),
    },
    circular: {
      ...data(32, on(0)),
      preserve: indices(32).map((i) => guard(i, (i + 1) % 32)),
    },
    weighted: weightedPath(100),
    unavailable: data(7, on(-1)),
  };
}

export function controls() {
  const p = data(4, on(0));
  const access = (i) => ["access", i];
  const edge = (i, j) => ["edge", i, j];
  const reach = (i, j) => ["reach", i, j];
  const examples = {
    variables: {
      ...p,
      program: [
        ...p.program,
        ["relation", "blocked", ["id"]],
        ["fact", ["blocked", 0], ["blocked", 2]],
      ],
      actions: [1, 4, 1, 2].map((cost, i) => edit(i, on(i), cost)),
      goal: [
        "exists",
        ["?i"],
        ["and", ["node", "?i"], on("?i"), ["not", ["blocked", "?i"]]],
      ],
    },
    recursion: {
      ...p,
      program: [
        "begin",
        ["relation", "edge", ["a", "b"]],
        ["relation", "reach", ["x", "y"]],
        ["rule", reach("?x", "?y"), edge("?x", "?y")],
        ["rule", reach("?x", "?y"), reach("?x", "?z"), edge("?z", "?y")],
      ],
      actions: [
        edit(0, edge(0, 1)),
        edit(1, edge(1, 2)),
        edit(2, edge(0, 2), 5),
        edit(3, edge(2, 0)),
      ],
      goal: reach(0, 0),
    },
    nested: {
      ...p,
      program: [
        ...p.program,
        ["relation", "ready", ["id"]],
        [
          "rule",
          ["ready", "?i"],
          ["node", "?i"],
          ["not", ["or", ["not", on("?i")], ["and", on(2), ["not", on(3)]]]],
        ],
      ],
      goal: ["and", ["ready", 0], on(1)],
    },
    duplicates: {
      ...p,
      actions: [
        edit(0, on(0), 5),
        edit(1, on(0), 2),
        edit(2, on(0), 2),
        edit(3, on(1)),
      ],
    },
    opposite: {
      ...p,
      actions: [
        edit(0, on(0)),
        edit(1, on(0), 1, "retract"),
        edit(2, on(1)),
        edit(3, on(2)),
      ],
      goal: ["and", on(0), on(1)],
    },
    protected: {
      ...p,
      program: [
        ...p.program,
        ["relation", "access", ["id"]],
        ["rule", access(0), on(0)],
        ["rule", access(1), on(0)],
        ["rule", access(0), on(1)],
      ],
      actions: [1, 3, 1, 1].map((cost, i) => edit(i, on(i), cost)),
      protect: [{ relation: "access", except: [access(0)] }],
      goal: access(0),
      observe: [access(0), access(1)],
    },
    invariant: {
      ...p,
      program: [
        ...p.program,
        ["invariant", guard(0, 1).atom, { assert: "none" }],
      ],
    },
    prefix: { ...p, preserve: [guard(0, 1), guard(1, 0)] },
    budget: { ...p, goal: ["and", on(0), on(1)], budget: 2 },
  };
  return Object.fromEntries(
    Object.entries(examples).map(([name, q]) => [
      name,
      structuredClone({ ...q, revision: name }),
    ])
  );
}

// In this family only, every defining body spells out one complete assignment.
// Interpret each row directly from the requested actions and the original facts.
export function seedTruth(p, mask) {
  invariant.ok(
    Number.isInteger(mask) && mask >= 0 && mask < 2 ** p.actions.length
  );
  const facts = new Set(),
    truth = new Set();
  for (const [op, ...args] of p.program.slice(1)) {
    if (op === "fact") {
      for (const [, i] of args) {
        facts.add(i);
      }
    }
  }
  p.actions.forEach(({ edit: [op, [, j]] }, i) => {
    if ((mask >>> i) & 1) {
      if (op === "fact") {
        facts.add(j);
      } else {
        facts.delete(j);
      }
    }
  });
  for (const [op, head, ...body] of p.program.slice(1)) {
    if (
      op === "rule" &&
      body.every((x) =>
        x[0] === "bit" ? facts.has(x[1]) : !facts.has(x[1][1])
      )
    ) {
      truth.add(head[0]);
    }
  }
  return { safe: !truth.has("blocked"), goal: truth.has("hit") };
}

// All permutations of single-use edits, with a direct assignment lookup.
// Positive prices allow stopping a path on reaching its first goal.
function seedAnswer(p) {
  const table = indices(2 ** p.actions.length).map((mask) =>
    seedTruth(p, mask)
  );
  let best = Number.POSITIVE_INFINITY,
    path = null;
  function visit(used, price, actions) {
    if (price >= best || !table[used].safe) {
      return;
    }
    if (table[used].goal) {
      best = price;
      path = actions;
      return;
    }
    for (const [i, a] of p.actions.entries()) {
      if (!(used & (1 << i))) {
        visit(used | (1 << i), price + a.cost, [...actions, i]);
      }
    }
  }
  visit(0, 0, []);
  return path;
}

// Geometric structure alone determines the optimum of this weighted path.
// An omitted vertex forces its neighbor to be chosen. Compare action order
// as well as price and report the first tied minimum, under positive costs.
export function cover(p) {
  const edges = p.goal.slice(1);
  const vertices = [edges[0][1][1], ...edges.map((e) => e[2][1])];
  invariant.equal(new Set(vertices).size, p.actions.length);
  const cheaper = (a, b) => {
    if (a.price !== b.price) {
      return a.price < b.price ? a : b;
    }
    for (const [i, j] of a.path.entries()) {
      if (j !== b.path[i]) {
        return j < b.path[i] ? a : b;
      }
    }
    return a;
  };
  let selected = { price: 0, path: [] },
    omitted = selected;
  for (const v of vertices) {
    const prior = cheaper(selected, omitted);
    omitted = selected;
    selected = {
      price: prior.price + p.actions[v].cost,
      path: [...prior.path, v].sort((x, y) => x - y),
    };
  }
  return cheaper(selected, omitted);
}

// Same construction as the optional graph benchmark, on this checkout.
// This input changes as production imports change. Keep it separate from
// the fixed fixture hashes. No files are edited by this calculation.
export function imports() {
  const root = process.cwd();
  const files = listNonTestPackageTs(root).filter((x) =>
    x.startsWith("packages/core/src/")
  );
  const edges = analyzeTypeScriptCorpus(root, files).importEdges;
  const group = (x) => x.split("/")[3];
  const groups = new Set(files.map(group).filter((x) => /^[a-z-]+$/.test(x)));
  const removable = [...new Set(edges.map((pair) => pair.map(group).join(":")))]
    .map((x) => x.split(":"))
    .filter(([a, b]) => a !== b && groups.has(a) && groups.has(b))
    .sort();
  const components = [...new Set(removable.flat())];
  return lionImportProblem({
    edges,
    components,
    removable,
    retain: [["logic", "errors"]],
    budget: 256,
  });
}

// Every acyclic graph admits a topological order. Keeping all forward edges
// is cheapest within an order. Retain logic → errors as in the benchmark.
function importMin(p) {
  const edits = p.actions.map(({ cost, edit: [, [, from, to]] }) => ({
    cost,
    from,
    to,
  }));
  const names = new Set(edits.flatMap((e) => [e.from, e.to]));
  invariant.ok(edits.some((e) => e.from === "logic" && e.to === "errors"));
  let best = Number.POSITIVE_INFINITY,
    orders = 0;
  function extend(order) {
    if (order.length < names.size) {
      for (const n of names) {
        if (!order.includes(n)) {
          extend([...order, n]);
        }
      }
      return;
    }
    orders++;
    if (order.indexOf("logic") > order.indexOf("errors")) {
      return;
    }
    let price = 0;
    for (const { cost, from, to } of edits) {
      if (order.indexOf(from) > order.indexOf(to)) {
        price += cost;
      }
    }
    best = Math.min(price, best);
  }
  extend([]);
  return { orders, best };
}
const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
function observed(p) {
  const q = makeTrue(p);
  invariant.ok(verifyChange(p, q));
  return {
    cost: q.cost,
    path: q.witness?.steps.map((s) => Number(s.action.id)) ?? null,
    status: q.status,
    cuts: !!q.coverage?.cuts,
  };
}
export function checkCases() {
  // Digests from serializing the original problem constructors in
  // scale/{oracle,bench}.ts before calls to either search procedure.
  const rows = seeded(),
    large = scale();
  invariant.equal(
    hash(rows),
    "c09c1c178012912ccefd7074e71205e440cc2bb754583a384b66ba0a4fced0a1"
  );
  invariant.equal(
    hash(large),
    "2e9327201de6b5488700bf705d82b22c6b35532ccd1c1a937e47ad51da689957"
  );
  const totals = { changed: 0, impossible: 0, already: 0, edits: 0 };
  for (const p of rows) {
    const path = seedAnswer(p);
    const actual = observed(p);
    invariant.equal(actual.cuts, true);
    invariant.deepEqual(actual.path, path);
    invariant.equal(
      actual.cost,
      path === null ? null : path.reduce((s, i) => s + p.actions[i].cost, 0)
    );
    totals[
      path === null ? "impossible" : path.length ? "changed" : "already"
    ]++;
    totals.edits += path?.length ?? 0;
  }
  invariant.deepEqual(totals, {
    changed: 63,
    impossible: 14,
    already: 19,
    edits: 114,
  });
  const weighted = cover(large.weighted);
  invariant.equal(weighted.price, 181);
  const expected = {
    required: indices(256),
    reverse: indices(32).reverse(),
    circular: null,
    weighted: weighted.path,
    unavailable: null,
  };
  const prices = {};
  for (const [name, p] of Object.entries(large)) {
    const result = observed(p);
    invariant.deepEqual(result.path, expected[name]);
    invariant.equal(
      result.cost,
      result.path?.reduce((s, i) => s + p.actions[i].cost, 0) ?? null
    );
    invariant.equal(result.cuts, true);
    prices[name] = result.cost;
  }
  const problems = controls();
  const tests = Object.fromEntries(
    Object.entries(problems).map(([k, p]) => [k, observed(p)])
  );
  const paths = {
    variables: [3],
    recursion: [0, 1, 3],
    nested: [0, 1],
    duplicates: [1],
    opposite: [0, 2],
    protected: [1],
    invariant: [1, 0],
    prefix: null,
    budget: null,
  };
  for (const [key, result] of Object.entries(tests)) {
    invariant.deepEqual(result.path, paths[key]);
    invariant.equal(
      result.cost,
      paths[key]?.reduce((sum, i) => sum + problems[key].actions[i].cost, 0) ??
        null
    );
    invariant.equal(
      result.status,
      key === "budget"
        ? "incomplete"
        : key === "prefix"
          ? "impossible"
          : "optimal"
    );
    invariant.equal(result.cuts, key !== "opposite" && key !== "budget");
  }
  const graph = imports(),
    minimum = importMin(graph),
    q = makeTrue(graph);
  invariant.equal(q.cost, minimum.best);
  invariant.ok(verifyChange(graph, q));
  return {
    totals,
    prices,
    tests,
    graph: {
      ...minimum,
      revision: graph.revision,
      n: graph.actions.length,
      actions: q.witness.steps.map((s) => s.action.id),
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(checkCases()));
}
