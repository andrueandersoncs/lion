import invariant from "node:assert/strict";
import { lasso, verifies } from "./evidence.mjs";
import { publicCases } from "./public.mjs";
import { answer } from "./questions.mjs";

// Decode the concrete deterministic transition tables in the public test
// programs from their source, independently of any returned proof.
function decode({ program }) {
  const spec = program[1][2];
  const { init, actions, p, q, wf, sf, step, stuttering } = spec;
  invariant.deepEqual(init, ["array/make", 0]);
  invariant.deepEqual(step.slice(0, 2), ["lambda", ["s", "act"]]);
  invariant.equal(step[2][0], "cond");
  invariant.deepEqual(step[2].at(-1), ["else", null]);
  for (const list of [actions, wf, sf]) {
    invariant.equal(list[0], "array/make");
  }
  const rows = step[2].slice(1, -1).map(([test, to]) => {
    const from = test[1][2],
      action = test[2][2];
    invariant.deepEqual(test, ["and", ["=", "s", from], ["=", "act", action]]);
    return { from, action, to };
  });
  const vertices = new Set([0]);
  const edges = [];
  for (const x of vertices) {
    for (const a of actions.slice(1)) {
      const found = rows.find((e) => e.from === x && e.action === a);
      if (found) {
        vertices.add(found.to);
        edges.push(found);
      }
    }
  }
  const states = [...vertices],
    initial = [0];
  const named = {
    states,
    initial,
    edges,
    pIndices: states.filter((x) => x === p),
    qIndices: states.filter((x) => x === q),
  };
  const index = (x) => states.indexOf(x);
  const indexed = {
    states: states.map(index),
    initial,
    edges: edges.map(({ from, action, to }) => ({
      from: index(from),
      action,
      to: index(to),
    })),
    pIndices: named.pIndices.map(index),
    qIndices: named.qIndices.map(index),
  };
  return {
    named,
    indexed,
    options: { wf: wf.slice(1), sf: sf.slice(1), stuttering },
  };
}

export function comparison() {
  const sample = publicCases();
  const rows = {};
  for (const [name, item] of Object.entries(sample.cases)) {
    const { named, indexed, options } = decode(item);
    const result = item.actual.answer,
      own = answer(named, options);
    invariant.equal(own.progress.holds, result.holds, name);
    if (result.holds) {
      invariant.ok(verifies(indexed, options, result), name);
    } else {
      invariant.ok(lasso(named, options, result.counterexample), name);
      invariant.ok(lasso(named, options, own.progress.counterexample), name);
    }
    rows[name] = { named, indexed, options, own };
  }
  const test = rows.restart;
  const altered = sample.cases.strong.actual.answer;
  invariant.equal(sample.challenge.actual.shorter, true);
  invariant.ok(!verifies(test.indexed, test.options, altered));
  invariant.ok(!rows.dead.own.must.includes(0));
  invariant.ok(rows.dead.own.progress.holds);
  return { sample, rows };
}
if (import.meta.main) {
  console.log(JSON.stringify(comparison()));
}
