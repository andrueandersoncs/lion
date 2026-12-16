import invariant from "node:assert/strict";
import {
  compileProbeSteps,
  makeProbeScratch,
  tryFastFilter,
  walkCompiledProbeSteps,
} from "../../../packages/core/src/logic/fast-operators.ts";
import {
  Atom,
  LogicForm,
  LogicVariable,
  sameValue,
} from "../../../packages/core/src/logic/terms.ts";
import { binding } from "./binding.mjs";
import { assignments, partitions } from "./partitions.mjs";

// Independent column scan. This also defines exactly what lookup and count
// mean here. No claim about index construction or lookup work follows.
function table(rows) {
  function lookup(positions, values) {
    return rows.filter((row) =>
      positions.every((p, i) => sameValue(row[p], values[i]))
    );
  }
  return { lookup, count: (...args) => lookup(...args).length };
}
function direct(names, given, rows) {
  const out = [];
  for (const [slot, row] of rows.entries()) {
    const answer = new Map(given);
    let matched = true;
    for (const [i, name] of names.entries()) {
      if (!answer.has(name)) {
        answer.set(name, row[i]);
      } else if (!sameValue(row[i], answer.get(name))) {
        matched = false;
        break;
      }
    }
    if (matched) {
      out.push({ slot, answer });
    }
  }
  return out;
}

export function compare(names, given, rows) {
  const rule = binding(names, given, sameValue);
  const charges = [];
  const results = Array.from(rule.answers(rows, (slot) => charges.push(slot)));
  invariant.deepEqual(results, direct(names, given, rows));
  const vars = new Map();
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    vars.set(name, [...(vars.get(name) ?? []), i]);
  }
  const data = table(rows);
  const [step] = compileProbeSteps(
    [{ vars, rows: data, constPos: [], constVals: [] }],
    [0],
    given
  );
  invariant.deepEqual(step.selfChecks, rule.edges);
  invariant.deepEqual(
    step.freeBindings,
    rule.fresh.map(([name, j]) => [j, name])
  );
  invariant.deepEqual(
    step.boundVarPos,
    rule.anchors.map((x) => x[0])
  );
  const current = new Map(given);
  let hits = 0,
    ticks = 0;
  const steps = [step];
  const error = walkCompiledProbeSteps(
    steps,
    makeProbeScratch(steps),
    current,
    () => {
      const { slot, answer } = results[hits++];
      invariant.deepEqual([...current], [...answer]);
      for (const [name, value] of answer) {
        invariant.ok(Object.is(current.get(name), value));
      }
      invariant.ok(rule.check(rows[slot], answer));
      const back = rule.emit(current);
      invariant.ok(rows[slot].every((x, j) => sameValue(x, back[j])));
    },
    undefined,
    {
      tick(n) {
        ticks += n;
      },
    }
  );
  invariant.equal(error, undefined);
  invariant.deepEqual(current, given);
  invariant.equal(hits, results.length);
  invariant.equal(ticks, charges.length);
  const atom = new Atom(
    { name: "a" },
    names.map((n) => new LogicVariable(n))
  );
  let spent = 0;
  const anti = tryFastFilter(
    new LogicForm("not", [atom]),
    [given],
    true,
    () => data,
    {
      tick(n) {
        spent += n;
      },
    }
  );
  invariant.equal(spent, 1);
  const fallback =
    vars.size < names.length && names.some((name) => !given.has(name));
  invariant.equal(anti === undefined, fallback);
  if (!fallback) {
    invariant.deepEqual(anti.rows, hits ? [] : [given]);
  }
  const count = ticks === 0;
  if (rule.countSuffices) {
    invariant.equal(count, hits === 0);
  }
  return {
    results,
    charges,
    fallback,
    extra: fallback && rule.countSuffices,
    wrong: count !== (hits === 0),
  };
}

function* inputs(names, known = new Map()) {
  if (!names.length) {
    yield known;
    return;
  }
  const [name, ...tail] = names;
  yield* inputs(tail, known);
  for (const value of [false, true]) {
    yield* inputs(tail, new Map([...known, [name, value]]));
  }
}

export function auditNative() {
  let cases = 0,
    empty = 0,
    hits = 0,
    ticks = 0,
    extra = 0,
    unsafe = 0,
    reversed = 0;
  for (let n = 0; n <= 5; n++) {
    const rows = assignments(n);
    for (const pattern of partitions(n)) {
      const names = pattern.map((i) => `p${i}`);
      for (const given of inputs([...new Set(names)])) {
        const record = compare(names, given, rows);
        cases++;
        extra += Number(record.extra);
        ticks += record.charges.length;
        hits += record.results.length;
        invariant.ok(
          record.results.length === 2 ** (new Set(names).size - given.size)
        );
        const reversedRows = rows.toReversed();
        const others = compare(names, given, reversedRows);
        invariant.deepEqual(
          others.results.map((x) => x.answer),
          record.results.map((x) => x.answer).reverse()
        );
        reversed += Number(record.results.length > 1);
        const rule = binding(names, given, sameValue);
        const no = rows.filter(
          (row) =>
            rule.known(row) &&
            !record.results.some(({ slot }) => row === rows[slot])
        );
        const mismatch = compare(names, given, no.length ? [no[0]] : []);
        invariant.equal(mismatch.wrong, !rule.countSuffices);
        unsafe += Number(mismatch.wrong);
        empty += Number(mismatch.results.length === 0);
      }
    }
  }
  const a = { a: 0, b: 1 },
    b = { b: 1, a: 0 },
    names = ["actor", "actor"];
  invariant.ok(sameValue(a, b));
  const rows = [
    [0, 1],
    [a, b],
    [b, a],
    [a, b],
  ];
  const selected = compare(names, new Map(), rows);
  const fixed = compare(names, new Map([["actor", b]]), rows);
  invariant.equal(selected.charges.length, 4);
  invariant.equal(fixed.charges.length, 3);
  const key = ({ answer }) => Object.keys(answer.get("actor"))[0];
  const free = selected.results.map(key),
    prior = fixed.results.map(key);
  invariant.deepEqual(free, ["a", "b", "a"]);
  invariant.deepEqual(prior, ["b", "b", "b"]);
  invariant.ok(
    binding(names, new Map(), sameValue).check(rows[1], fixed.results[0].answer)
  );
  const tied = compare(["x", "x", "y"], new Map([["x", 0]]), [[0, 0, 1]]);
  invariant.ok(tied.extra);
  return {
    cases,
    empty,
    hits,
    ticks,
    extra,
    unsafe,
    reversed,
    free,
    prior,
    charges: [selected.charges.length, fixed.charges.length],
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(auditNative()));
}
