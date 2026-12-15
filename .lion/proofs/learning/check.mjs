// Binary finite model for STEP.1. The bits encode whole relations, including
// partial and nondeterministic steps. No generator assumes the desired laws.
import { deepStrictEqual as equal } from "node:assert/strict";

const bits = [0, 1];
const pairs = bits.flatMap((x) => bits.map((y) => [x, y]));
const triples = bits.flatMap((w) => pairs.map(([o, v]) => [w, o, v]));
const contains = (n, k) => Boolean(n & (1 << k));
const subsets = (xs) =>
  Array.from({ length: 2 ** xs.length }, (_, mask) =>
    xs.filter((_, i) => contains(mask, i))
  );
const tasks = subsets(pairs);
const steps = subsets(triples);
const groups = subsets(bits).filter((g) => g.length);
const accepts = (q, v, a) => q.some(([x, b]) => v === x && a === b);
const enabled = (t, w) => t.some(([x]) => x === w);
const valid = (q, v) => bits.filter((a) => accepts(q, v, a));

// Before observing, choose one of the four functions from replies to answers.
function before(step, task, group) {
  return pairs.some((f) =>
    group.every(
      (w) =>
        enabled(step, w) &&
        step.every(([x, o, v]) => w !== x || accepts(task, v, f[o]))
    )
  );
}
// After observing, intersect valid answers in each group of successors.
// An unreachable reply imposes no condition. A blocked input is fatal.
function after(step, task, group) {
  const inputs = new Set();
  const options = [new Set(bits), new Set(bits)];
  for (const [w, o, v] of step) {
    if (!group.includes(w)) {
      continue;
    }
    inputs.add(w);
    for (const a of options[o]) {
      if (!valid(task, v).includes(a)) {
        options[o].delete(a);
      }
    }
  }
  return inputs.size === group.length && options.every((s) => s.size > 0);
}
export function check() {
  const results = {
    stepCases: 0,
    policyErrors: 0,
    readCases: 0,
    readErrors: 0,
    sequenceCases: 0,
    pathErrors: 0,
    guardedErrors: 0,
  };
  for (const step of steps) {
    for (const task of tasks) {
      for (const g of groups) {
        results.stepCases++;
        results.policyErrors += Number(
          before(step, task, g) !== after(step, task, g)
        );
      }
    }
  }
  // A total read-only source question reports one valid answer. Check ANS.1
  // independently using all nonempty information sets.
  const resolves = (q, g) => bits.some((a) => g.every((w) => accepts(q, w, a)));
  for (const source of tasks) {
    if (!bits.every((w) => valid(source, w).length)) {
      continue;
    }
    const read = source.map(([w, o]) => [w, o, w]);
    for (const target of tasks) {
      results.readCases++;
      const determines = groups.every(
        (g) => !resolves(source, g) || resolves(target, g)
      );
      results.readErrors += Number(before(read, target, bits) !== determines);
    }
  }
  // Two silent binary steps. Postcondition true isolates executability.
  for (const t of tasks) {
    for (const u of tasks) {
      const paths = t.flatMap(([w, v]) =>
        u.filter(([x]) => x === v).map(([, z]) => [w, z])
      );
      const blocked = new Set(
        t.filter(([, v]) => !enabled(u, v)).map(([w]) => w)
      );
      const guarded = paths.filter(([w]) => !blocked.has(w));
      for (const w of bits) {
        const successors = valid(t, w);
        const spec =
          successors.length > 0 &&
          successors.every((v) => valid(u, v).length > 0);
        results.sequenceCases++;
        results.pathErrors += Number(enabled(paths, w) !== spec);
        results.guardedErrors += Number(enabled(guarded, w) !== spec);
      }
    }
  }
  return results;
}

export function grants(model) {
  const {
    verified,
    vacuous,
    swapped,
    after: rows,
    safe,
    solves,
    withoutDark,
  } = model;
  equal([verified, vacuous, swapped], [true, false, false]);
  equal(solves, [{ t: "test" }]);
  equal(withoutDark.map((x) => x.t).sort(), [
    "addAlice",
    "noise",
    "partial",
    "test",
  ]);
  const choices = (t, o) =>
    safe.filter((x) => x.t === t && x.o === o).map((x) => x.p);
  const states = (t, o) =>
    rows
      .filter((x) => x.t === t && x.o === o)
      .map((x) => x.v)
      .sort();
  equal(states("test", "lit"), ["a"]);
  equal(states("test", "dark"), ["b"]);
  equal(states("addAlice", "done"), ["a", "ab"]);
  equal(choices("test", "dark"), ["Bob"]);
  equal(choices("partial", "lit"), ["Alice"]);
  const readings = ["test", "noise"].map((t) => rows.filter((x) => x.t === t));
  for (const field of ["o", "v"]) {
    equal(...readings.map((xs) => new Set(xs.map((x) => x[field]))));
  }
  const policy = {
    oneFixed: readings.map((xs) =>
      ["a", "b"].some((v) => xs.every((x) => x.v === v))
    ),
    hiddenState: readings.map((xs) =>
      xs.every((x) => ["a", "b"].includes(x.v))
    ),
    visibleReply: ["test", "noise"].map((t) => solves.some((x) => x.t === t)),
  };
  const results = {
    learningThenRevoke: choices("test", "lit").includes("Alice"),
    addingThenRevoke: choices("addAlice", "done").includes("Alice"),
    informative: policy.visibleReply[0],
    uninformative: policy.visibleReply[1],
    policySignatures: new Set(
      Object.values(policy).map((xs) => JSON.stringify(xs))
    ).size,
  };
  return { results, policy };
}
if (import.meta.main) {
  console.log(check());
}
