import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync, safeStdlib } from "@lionlang/core";
import { obligations, reconstruct, search, walk } from "./language.mjs";
import { native, oracle, tables } from "./oracle.mjs";

const reference = JSON.parse(
  readFileSync("packages/core/src/modules/planning/make-true.json", "utf8")
);
export function problem(costs, budget) {
  return { actions: costs.map((cost) => ({ cost })), budget };
}
export function compare(costs, budget, assess) {
  const expected = oracle(costs, budget, assess);
  const { visits, result, coverage } = expected;
  invariant.deepEqual(native(costs, budget, assess), { result, visits });
  const p = problem(costs, budget);
  const log = [];
  const actual = walk(p, (path) => {
    const row = assess(path);
    log.push({ path, ...row });
    return row.state;
  });
  invariant.deepEqual(actual, result);
  invariant.deepEqual(log, visits);
  const events = [];
  const world = {
    checkPrefix: (path) => {
      events.push(path);
      return assess(path);
    },
  };
  invariant.deepEqual(reconstruct(null, p, world, visits), result);
  invariant.deepEqual(
    events,
    visits.map((x) => x.path)
  );
  if (!actual.cut) {
    invariant.deepEqual(obligations(p, log, actual.price), coverage);
  }
  return expected;
}

// Execute three well-formed but wrong Lion variants. The first changes
// strictness, the second checks the budget first and the third changes
// only the order of actions, not the prices or their identifiers.
function mutants() {
  const edit = (fn) => {
    const x = structuredClone(search);
    const program = x[2];
    fn(program[2][2][2], program);
    return x;
  };
  return {
    equality: edit((body) => {
      const guard = body[2][0];
      const less = guard[2][1];
      invariant.equal(less[0], "number/lessThan");
      guard[2] = [less[0], less[2], less[1]];
    }),
    budget: edit((body) => {
      [body[2], body[3]] = [body[3], body[2]];
    }),
    order: edit((_, program) => {
      program[1][2] = ["quote", [1, 0]];
    }),
  };
}

function trial(ast, costs, budget, ask) {
  const visits = [];
  const assess = (path) => {
    const row = ask(path);
    visits.push({ path, ...row });
    return row.state;
  };
  const result = evalLionSync([ast, ["quote", costs], budget, "assess"], {
    environment: { ...safeStdlib, assess },
  });
  return { result, visits };
}
export function exhaustive() {
  invariant.deepEqual(search, reference);
  invariant.equal(JSON.stringify(search), JSON.stringify(reference));
  const hash = createHash("sha256"),
    faults = mutants(),
    samples = {},
    different = { equality: 0, budget: 0, order: 0 };
  let tested = 0,
    cut = 0,
    incumbent = 0,
    completions = 0,
    asks = 0,
    required = 0;
  for (const { costs, budget, assess } of tables()) {
    tested++;
    const { result, visits, coverage } = compare(costs, budget, assess);
    hash.update(JSON.stringify([costs, budget, result, visits, coverage]));
    asks += visits.length;
    if (result.cut) {
      cut++;
      incumbent += Number(result.price !== null);
    } else {
      completions++;
      required += coverage.required.length;
    }
    for (const [name, ast] of Object.entries(faults)) {
      const answer = trial(ast, costs, budget, assess);
      if (!same(answer, { result, visits })) {
        different[name]++;
        if (
          (name === "order" &&
            result.price === answer.result.price &&
            result.price !== null &&
            !same(result.path, answer.result.path)) ||
          (name !== "order" &&
            !result.cut &&
            answer.result.cut &&
            same(visits, answer.visits))
        ) {
          samples[name] ??= { costs, budget, visits, result, answer };
        }
      }
    }
  }
  invariant.equal(Object.keys(samples).length, 3);
  return {
    tested,
    cut,
    incumbent,
    asks,
    completions,
    required,
    different,
    samples,
    digest: hash.digest("hex"),
    expression: JSON.stringify(search).length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(exhaustive()));
}
