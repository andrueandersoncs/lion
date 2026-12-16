// One term must work on every row. A request for x is represented by x10.
// If two terms ask for x, the next reply need not be the same.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
export const operators = ["not", "and", "or", "implies", "was", "cond"];
const atoms = ["x", "y", "z"];
export const requests = ["x10", "y10", "z10"];
const node = (a, t, f) => a + t + f;
const level = ["0", "1"];
for (const height of [1, 2]) {
  const previous = level.slice();
  for (const x of atoms) {
    for (const t of previous) {
      for (const f of previous) {
        const term = node(x, t, f);
        if (height === 1 || term.length > 3) {
          level.push(term);
        }
      }
    }
  }
}
const depth1 = new Set(level.slice(0, 14));
const order = new Set(level);
const tables = Array.from({ length: 256 }, (_, i) => i);
const columns = [170, 204, 240];
const leaf = (s) => s === "0" || s === "1";
export function branch(test, t, f) {
  if (leaf(test)) {
    return test === "1" ? t : f;
  }
  // Preorder, and at most one more request in either child of the test.
  const end = leaf(test[1]) ? 2 : 4;
  const yes = branch(test.slice(1, end), t, f);
  if (!depth1.has(yes)) {
    return null;
  }
  const no = branch(test.slice(end), t, f);
  return depth1.has(no) ? node(test[0], yes, no) : null;
}
const reactive = {
  not: (a) => branch(a, "0", "1"),
  and: (a, b) => branch(a, b, "0"),
  or: (a, b) => branch(a, "1", b),
  implies: (a, b) => branch(a, b, "1"),
  was: (a) => a,
  cond: branch,
};
const staticOps = {
  not: (a) => 255 ^ a,
  and: (a, b) => a & b,
  or: (a, b) => a | b,
  implies: (a, b) => (255 ^ a) | b,
  was: (a) => a,
  cond: (a, b, c) => (a & b) | ((255 ^ a) & c),
};
function seeds(ordered) {
  const keys = ordered ? ["0", "1", ...requests] : [0, 255, ...columns];
  const terms = [false, true, ...atoms];
  return new Map(keys.map((k, i) => [k, terms[i]]));
}
function complete(ordered) {
  const m = seeds(ordered);
  // A constructive witness for every point of the upper bound.
  if (ordered) {
    for (const tree of level) {
      if (m.has(tree)) {
        continue;
      }
      const p = leaf(tree[1]) ? 2 : 4;
      m.set(tree, [
        "cond",
        tree[0],
        m.get(tree.slice(1, p)),
        m.get(tree.slice(p)),
      ]);
    }
  } else {
    const build = (n, i, base) =>
      i === 3
        ? Boolean(n & (1 << base))
        : [
            "cond",
            atoms[i],
            build(n, i + 1, base + (1 << i)),
            build(n, i + 1, base),
          ];
    for (const n of tables) {
      if (!m.has(n)) {
        m.set(n, build(n, 0, 0));
      }
    }
  }
  return m;
}
export function close(ops, ordered) {
  if (ops.includes("cond")) {
    return complete(ordered);
  }
  const algebra = ordered ? reactive : staticOps;
  const m = seeds(ordered);
  const binary = ops.filter((op) => algebra[op].length === 2);
  function add(name, a, b) {
    const result = algebra[name](a, b);
    if (result === null || m.has(result)) {
      return;
    }
    m.set(
      result,
      b === undefined ? [name, m.get(a)] : [name, m.get(a), m.get(b)]
    );
  }
  // Each insertion is eventually visited, including the last inserted pair.
  for (const a of m.keys()) {
    if (ops.includes("not")) {
      add("not", a);
    }
    for (const b of m.keys()) {
      for (const op of binary) {
        add(op, a, b);
        if (a !== b) {
          add(op, b, a);
        }
      }
      if (a === b) {
        break;
      }
    }
  }
  return m;
}
// Independently evaluate a witness with concrete requests. No subtree sharing
// of a result, even when both operands are represented by the same object.
export function execute(term, ask) {
  const run = (t) => {
    if (typeof t === "boolean") {
      return t;
    }
    if (typeof t === "string") {
      return ask(t);
    }
    const [op, a, b, c] = t;
    switch (op) {
      case "and":
        return run(a) && run(b);
      case "or":
        return run(a) || run(b);
      case "implies":
        return !run(a) || run(b);
      case "not":
        return !run(a);
      case "was":
        return run(a);
      case "cond":
        return run(a) ? run(b) : run(c);
      default:
        throw new Error(String(op));
    }
  };
  return run(term);
}
export function readout(term, ordered) {
  if (!ordered) {
    let bits = 0;
    for (let i = 0; i < 8; i++) {
      if (execute(term, (x) => Boolean(i & (1 << atoms.indexOf(x))))) {
        bits |= 1 << i;
      }
    }
    return bits;
  }
  const next = {};
  const explore = (replies) => {
    let i = 0,
      name;
    try {
      const value = execute(term, (x) => {
        if (i === replies.length) {
          name = x;
          throw next;
        }
        return replies[i++];
      });
      return value ? "1" : "0";
    } catch (e) {
      if (e !== next) {
        throw e;
      }
      if (replies.length === 2) {
        return null;
      }
      const yes = explore([...replies, true]),
        no = explore([...replies, false]);
      return yes === null || no === null ? null : node(name, yes, no);
    }
  };
  return explore([]);
}
function validate(t, ops) {
  if (typeof t === "boolean" || atoms.includes(t)) {
    return;
  }
  invariant.ok(Array.isArray(t) && ops.includes(t[0]));
  invariant.equal(t.length, staticOps[t[0]].length + 1);
  for (const child of t.slice(1)) {
    validate(child, ops);
  }
}
export function verify(m, ops, ordered) {
  let combinations = 0;
  for (const [key, t] of m) {
    validate(t, ops);
    invariant.equal(readout(t, ordered), key);
  }
  for (const key of seeds(ordered).keys()) {
    invariant.ok(m.has(key));
  }
  if (ops.includes("cond")) {
    const all = ordered ? order : tables;
    for (const k of all) {
      invariant.ok(m.has(k));
    }
    invariant.equal(m.size, ordered ? order.size : tables.length);
    return combinations;
  }
  // All products checked by evaluating actual representatives. Branch() and
  // the bit operations used for candidate discovery are never called here.
  for (const op of ops) {
    for (const a of m.values()) {
      const check = (t) => {
        const key = readout(t, ordered);
        invariant.ok(key === null || m.has(key), `missing ${key}`);
        combinations++;
      };
      if (["was", "not"].includes(op)) {
        check([op, a]);
      } else {
        for (const b of m.values()) {
          check([op, a, b]);
        }
      }
    }
  }
  return combinations;
}
export const targets = [
  ["not", "x"],
  ["and", "x", "y"],
  ["or", "x", "y"],
  ["implies", "x", "y"],
  ["was", "x"],
  ["cond", "x", "y", "z"],
];
const basis = (flags) => operators.filter((_, i) => flags & (1 << i));
function minimal(rows, property) {
  const good = rows.filter(property);
  return good
    .filter(
      (a) =>
        !good.some(
          (b) => b.flags !== a.flags && (b.flags & a.flags) === b.flags
        )
    )
    .map((x) => x.ops);
}
export function failures() {
  const ops = ["implies"];
  const base = close(ops, true);
  const key = readout(["implies", "x", "y"], true);
  const rejected = [];
  function test(name, result) {
    invariant.throws(() => verify(result, ops, true), invariant.AssertionError);
    rejected.push(name);
  }
  const missing = new Map(base);
  missing.delete(key);
  test("missing", missing);
  test("order", new Map(base).set(key, ["implies", "y", "x"]));
  test("operator", new Map(base).set(key, ["and", "x", "y"]));
  test("truth", new Map(base).set(key, true));
  return rejected;
}
export function closure() {
  const rows = [],
    examples = [],
    hash = createHash("sha256");
  const counts = { static: 0, ordered: 0, members: 0 };
  for (let flags = 0; flags < 64; flags++) {
    const ops = basis(flags);
    const t = close(ops, false),
      r = close(ops, true);
    for (const [m, isOrdered] of [
      [t, false],
      [r, true],
    ]) {
      // Adding identity cannot change closure. The complete conditional basis
      // has one common exhaustive witness set, independent of extra syntax.
      if (flags < 16 || flags === 32) {
        counts[isOrdered ? "ordered" : "static"] += verify(m, ops, isOrdered);
        counts.members += m.size;
      } else {
        const reduced = close(
          flags >= 32 ? ["cond"] : ops.filter((x) => x !== "was"),
          isOrdered
        );
        invariant.deepEqual(m, reduced);
      }
      hash.update(JSON.stringify([...m]));
    }
    const targetsPresent = targets.map((term) => r.has(readout(term, true)));
    rows.push({
      flags,
      ops,
      truth: t.size,
      ordered: r.size,
      targets: targetsPresent,
    });
    if ([3, 5, 8, 32].includes(flags)) {
      examples.push({
        ops,
        table: targets.map((term) => t.get(readout(term, false)) ?? null),
        ordered: targets.map((term) => r.get(readout(term, true)) ?? null),
      });
    }
  }
  const truth = minimal(rows, (x) => x.truth === 256);
  const trees = minimal(rows, (x) => x.ordered === 590);
  const connectives = minimal(rows, (x) =>
    x.targets.slice(0, 5).every(Boolean)
  );
  const conditional = minimal(rows, (x) => x.targets[5]);
  return {
    truth,
    trees,
    connectives,
    conditional,
    examples,
    rows,
    counts,
    digest: hash.digest("hex"),
    rejected: failures(),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(closure()));
}
