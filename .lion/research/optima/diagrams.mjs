// GF.OPTIMA. Independent complete assignments. Bit i of a model selects
// edit i. Bit m of a truth table says whether model m is acceptable.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { certifySet } from "../../../packages/core/src/modules/planning/coverage.ts";
import closure from "../../../packages/core/src/modules/planning/families.json" with {
  type: "json",
};
import { Families } from "../../../packages/core/src/modules/planning/families.ts";
import {
  equal,
  requireCondition,
  runtimeFor,
} from "../../../packages/core/src/modules/planning/runtime.ts";
import { validateProblem } from "../../../packages/core/src/modules/planning/world.ts";

// Append just the extra export. Keep each original module and its real
// dependencies intact. Mutations have exactly one checked replacement site.
const dependencies = new Map([
  ["./coverage.ts", { certifySet }],
  ["./families.json", closure],
  ["./runtime.ts", { equal, requireCondition }],
]);
function expose(file, name, change) {
  const path = new URL(
    `../../../packages/core/src/modules/planning/${file}.ts`,
    import.meta.url
  );
  let source = readFileSync(path, "utf8");
  if (change) {
    const [from, to] = change;
    invariant.equal(source.split(from).length, 2, from);
    source = source.replace(from, to);
  }
  const { outputText, diagnostics } = ts.transpileModule(
    `${source}\nexport { ${name} };`,
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      reportDiagnostics: true,
    }
  );
  invariant.deepEqual(diagnostics, []);
  const loaded = {};
  compileFunction(outputText, ["require", "exports"])((id) => {
    invariant.ok(dependencies.has(id), id);
    return dependencies.get(id);
  }, loaded);
  invariant.equal(typeof loaded[name], "function");
  return loaded;
}

const original = expose("optimize", "cheapest");
const verifier = expose("check-cuts", "lowerBound");
const low = expose("optimize", "cheapest", [
  "Math.min(low.cost, high.cost + price)",
  "Number.isFinite(low.cost) ? low.cost : high.cost + price",
]);
const lowVerifier = expose("check-cuts", "lowerBound", [
  "Math.min(visit(l), price + visit(h))",
  "((a: number, b: number) => Number.isFinite(a) ? a : b)(visit(l), price + visit(h))",
]);
const dropTie = expose("optimize", "cheapest", [
  "cost === high.cost + price ? high.root : 0",
  "cost !== low.cost && cost === high.cost + price ? high.root : 0",
]);
const freeGaps = expose("optimize", "cheapest", [
  "result = d.branch(i, result, 0);",
  "result = d.branch(i, result, result);",
]);

const tableOf = (code, n) =>
  Array.from({ length: 2 ** n }, (_, m) => Boolean(code & (2 ** m)));
function build(table, costs) {
  const d = new Families(() => {});
  invariant.equal(table.length, 2 ** costs.length);
  function branch(i, m) {
    return i === costs.length
      ? Number(table[m])
      : d.branch(i, branch(i + 1, m), branch(i + 1, m + 2 ** i));
  }
  return {
    d,
    costs,
    bits: Array.from(costs.keys()),
    safe: 1,
    goal: branch(0, 0),
  };
}
const price = (m, costs) =>
  costs.reduce((n, c, i) => n + (m & (2 ** i) ? c : 0), 0);
const minimum = (xs, costs) =>
  xs.length ? Math.min(...xs.map((m) => price(m, costs))) : null;
function scalar(reader, domain) {
  const v = reader.lowerBound(domain, domain.goal);
  return v === Number.POSITIVE_INFINITY ? null : v;
}
function decode({ d, bits }, root) {
  const models = [];
  for (let m = 0; m < 2 ** bits.length; m++) {
    if (d.contains(root, new Set(bits.filter((i) => m & (2 ** i))))) {
      models.push(m);
    }
  }
  return models;
}
// Record gaps on accepting paths of the INPUT diagram. Compare output
// membership on every complete assignment, including skipped bits set high.
function gaps({ d, costs, goal }, models) {
  const n = costs.length;
  const flags = new Set();
  for (const m of models) {
    let x = goal,
      start = 0;
    while (x > 1) {
      const [i, l, h] = d.read(x);
      if (i > start) {
        flags.add(start ? "inside" : "before");
      }
      for (let j = start; j < i; j++) {
        invariant.equal(m & (2 ** j), 0);
      }
      start = i + 1;
      x = m & (2 ** i) ? h : l;
    }
    invariant.equal(x, 1);
    if (start < n) {
      flags.add(start ? "after" : "terminal");
    }
    for (let j = start; j < n; j++) {
      invariant.equal(m & (2 ** j), 0);
    }
  }
  return [...flags];
}
export function compare(table, costs) {
  invariant.ok(costs.every((c) => Number.isSafeInteger(c) && c > 0));
  const domain = build(table, costs);
  const candidates = table.flatMap((ok, i) => (ok ? [i] : []));
  invariant.deepEqual(decode(domain, domain.goal), candidates);
  const expected = exhaustive(candidates, costs);
  function read(optimizer, checker) {
    const root = optimizer.cheapest(domain)(domain.goal);
    return { bound: scalar(checker, domain), winners: decode(domain, root) };
  }
  return {
    expected,
    actual: read(original, verifier),
    low: read(low, lowVerifier),
    tie: read(dropTie, verifier),
    free: read(freeGaps, verifier),
    skips: gaps(domain, expected.winners),
  };
}
function exhaustive(candidates, costs) {
  const bound = minimum(candidates, costs);
  return {
    bound,
    winners: candidates.filter((m) => price(m, costs) === bound),
  };
}
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return { error: error.message };
  }
}
function zeroCost() {
  const invalid = build([true, true], [0]);
  const visited = build([false, true], [0]);
  const validate = (cost) =>
    validateProblem({
      revision: "v",
      program: ["begin", ["relation", "r", ["id"]]],
      goal: ["r", 0],
      actions: [{ id: "a", edit: ["fact", ["r", 0]], cost }],
      budget: 1,
      preserve: [],
    });
  validate(1);
  return {
    skipped: {
      expected: exhaustive([0, 1], [0]),
      actual: {
        bound: scalar(verifier, invalid),
        winners: decode(invalid, original.cheapest(invalid)(1)),
      },
    },
    visited: [
      attempt(() => original.cheapest(visited)(visited.goal)),
      attempt(() => scalar(verifier, visited)),
    ],
    problem: attempt(() => validate(0)),
  };
}

// Run the actual search and cut check as well on all-safe sample domains.
// This includes the separate check for an omitted optimal continuation.
function plan(code, costs, optimizer) {
  const run = runtimeFor(() => safeStdlib);
  const fresh = () => build(tableOf(code, costs.length), costs);
  const { cuts, path } = optimizer.optimize(run, fresh());
  function check(reader) {
    return attempt(() => reader.checkCuts(run, fresh(), cuts, path).cost);
  }
  return { path, normalCheck: check(verifier), lowCheck: check(lowVerifier) };
}

export function diagrams() {
  const counts = {
    tested: 0,
    assignments: 0,
    impossible: 0,
    unequal: 0,
    tied: 0,
    winning: 0,
    lowWrong: 0,
    lowMismatch: 0,
    tieLost: 0,
    tiePriceChanged: 0,
    hasGap: 0,
    freeMismatch: 0,
    freeChanged: 0,
  };
  const skips = { before: 0, inside: 0, after: 0, terminal: 0 };
  const examples = {};
  const failed = [];
  for (let code = 0; code < 256; code++) {
    for (let vector = 0; vector < 8; vector++) {
      const costs = [0, 1, 2].map((i) => 1 + ((vector >> i) & 1));
      const row = compare(tableOf(code, 3), costs);
      const { expected, actual, low: greedy, tie } = row;
      counts.tested++;
      counts.assignments += 8;
      counts.winning += expected.winners.length;
      counts.impossible += Number(expected.bound === null);
      counts.unequal += Number(new Set(costs).size > 1);
      counts.tied += Number(expected.winners.length > 1);
      counts.lowWrong += Number(greedy.bound !== expected.bound);
      counts.lowMismatch += Number(
        minimum(greedy.winners, costs) !== greedy.bound
      );
      counts.tieLost += Number(!same(tie.winners, expected.winners));
      counts.tiePriceChanged += Number(
        minimum(tie.winners, costs) !== expected.bound
      );
      const changed = !same(row.free.winners, expected.winners);
      counts.hasGap += Number(row.skips.length > 0);
      counts.freeChanged += Number(changed);
      counts.freeMismatch += Number(changed !== row.skips.length > 0);
      if (!same(actual, expected)) {
        failed.push({ code, costs, ...row });
      }
      for (const kind of row.skips) {
        skips[kind]++;
        examples[kind] ??= { code, costs, ...row };
      }
      if (code === 0) {
        examples.empty ??= { code, costs, ...row };
      }
      if (code === 6 && vector === 0) {
        examples.tie = { code, costs, ...row };
      }
      if (code === 82 && vector === 4) {
        examples.low = { code, costs, ...row };
      }
    }
  }
  const zero = zeroCost();
  const plans = {
    tie: plan(6, [1, 1, 1], original),
    dropped: plan(6, [1, 1, 1], dropTie),
    optimum: plan(82, [1, 1, 2], original),
    greedy: plan(82, [1, 1, 2], low),
  };
  return {
    metrics: {
      diagrams:
        counts.tested === 2048 &&
        counts.impossible === 8 &&
        counts.unequal === 1536 &&
        failed.length === 0 &&
        counts.lowWrong > 0 &&
        counts.lowMismatch === 0 &&
        plans.greedy.lowCheck === 2 &&
        plans.optimum.normalCheck === 1 &&
        plans.greedy.normalCheck.error === "Incorrect optimum" &&
        plans.optimum.lowCheck.error === "Incorrect optimum",
      skipped:
        failed.length === 0 &&
        counts.freeMismatch === 0 &&
        Object.values(skips).every((n) => n > 0) &&
        same(zero.skipped.expected, { bound: 0, winners: [0, 1] }) &&
        same(zero.skipped.actual, { bound: 0, winners: [0] }) &&
        zero.problem?.error === "Costs must be positive safe integers" &&
        zero.visited.every((v) => v.error),
      tie:
        failed.length === 0 &&
        counts.tied > 0 &&
        counts.tieLost === counts.tied &&
        counts.tiePriceChanged === 0 &&
        same(plans.tie.path, [0]) &&
        same(plans.dropped.path, [1]) &&
        plans.dropped.normalCheck.error === "Missing optimal tie",
    },
    counts,
    skips,
    examples,
    zero,
    plans,
    failed,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(diagrams()));
}
