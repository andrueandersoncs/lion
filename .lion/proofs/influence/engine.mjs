// Compile a fixed program. No table of assignments or concrete proofs enters
// this module. The sole grounding run includes every possible input fact.
import { strictEqual as equal, ok } from "node:assert/strict";
import { Families } from "../../../packages/core/src/modules/planning/families.ts";
import { capture, key } from "../derivations/capture.mjs";
import { decode } from "../derivations/derive.mjs";
import { range } from "./mixed.mjs";

function ground(input, questions) {
  const { optional, fixed, declarations, rules } = input;
  const sources = [...optional, ...fixed];
  const arity = new Map(declarations.map(([, n, cols]) => [n, cols.length]));
  const heads = new Set(rules.map((r) => r[1][0]));
  const atom = (a) =>
    Array.isArray(a) &&
    arity.get(a[0]) === a.length - 1 &&
    a
      .slice(1)
      .every(
        (x) =>
          typeof x === "string" ||
          typeof x === "boolean" ||
          Number.isSafeInteger(x)
      );
  ok(
    rules.every(
      ([tag, h, ...body]) =>
        tag === "rule" && atom(h) && body.length && body.every(atom)
    ),
    "plain positive rules required"
  );
  ok(
    sources.every(
      (f) =>
        atom(f) &&
        !heads.has(f[0]) &&
        f.every((x) => !String(x).startsWith("?"))
    ),
    "inputs must be separate ground atoms"
  );
  equal(new Set(sources.map(key)).size, sources.length);
  // Capture's public mask helper uses 32-bit arithmetic. Mark all facts
  // fixed for this one run and restore their roles when decoding templates.
  const { encoded } = capture({ ...input, optional: [], fixed: sources });
  const { apps, atoms } = decode(input, encoded);
  // A requested ground question may have no possible successful derivation.
  for (const a of questions) {
    ok(
      atom(a) && heads.has(a[0]) && a.every((x) => !String(x).startsWith("?"))
    );
    if (!atoms.some((t) => key(t) === key(a))) {
      atoms.push(a);
    }
  }
  return { apps, atoms, groups: encoded.groups, sources: sources.length };
}

// Compile winners in the same level, rule and match order used by Lion.
// The recursive components come from the compiled program, including rules
// with zero applications. Close each component before consuming its answers.
function winners(m, d, truth) {
  const { apps, atoms, groups } = m;
  const byGroup = new Map();
  for (const [i, a] of apps.entries()) {
    const g = groups[atoms[a.head][0]];
    if (!byGroup.has(g)) {
      byGroup.set(g, []);
    }
    byGroup.get(g).push(i);
  }
  const active = new Set(),
    closed = new Set();
  const won = apps.map(() => 0);
  function solve(g) {
    if (closed.has(g) || !byGroup.has(g)) {
      return;
    }
    ok(!active.has(g), "cycle between components");
    active.add(g);
    const indices = byGroup.get(g);
    for (const i of indices) {
      for (const b of apps[i].body) {
        const h = groups[atoms[b][0]];
        if (h !== g) {
          solve(h);
        }
      }
    }
    for (let round = 0; round <= atoms.length; round++) {
      const next = truth.slice();
      for (const i of indices) {
        const { head, body } = apps[i];
        const enabled = body.reduce((x, b) => d.and(x, truth[b]), 1);
        const first = d.and(enabled, d.not(next[head]));
        won[i] = d.or(won[i], first);
        next[head] = d.or(next[head], enabled);
      }
      if (next.every((v, i) => v === truth[i])) {
        closed.add(g);
        active.delete(g);
        return;
      }
      for (const i of indices) {
        truth[apps[i].head] = next[apps[i].head];
      }
    }
    throw new Error("no fixed point");
  }
  for (const g of byGroup.keys()) {
    solve(g);
  }
  return won;
}

// Only a chosen application reachable from this root appears in its proof.
// Boolean indicators share subtrees. The templates retain premise order
// and repeated references. Failure is a single null for this observation.
function proofBits(m, d, truth, won, root) {
  const seen = m.atoms.map(() => 0);
  seen[root] = truth[root];
  for (let n = 0; n <= seen.length; n++) {
    let changed = false;
    for (const [i, { head, body }] of m.apps.entries()) {
      if (!seen[head]) {
        continue;
      }
      const used = d.and(seen[head], won[i]);
      for (const child of body) {
        const next = d.or(seen[child], used);
        if (next !== seen[child]) {
          changed = true;
        }
        seen[child] = next;
      }
    }
    if (!changed) {
      return [
        truth[root],
        ...m.apps.map((a, i) => d.and(seen[a.head], won[i])),
      ];
    }
  }
  throw new Error("unsettled proof");
}
export function bits(d, roots) {
  const nodes = new Set(),
    variables = new Set();
  function visit(id) {
    if (id < 2 || nodes.has(id)) {
      return;
    }
    nodes.add(id);
    const [i, l, h] = d.read(id);
    variables.add(i);
    visit(l);
    visit(h);
  }
  for (const id of roots) {
    visit(id);
  }
  return { nodes: nodes.size, variables: [...variables].sort((a, b) => a - b) };
}
function influence(d, roots, n) {
  const deltas = range(n).map(() => 0);
  for (const id of new Set(roots)) {
    for (const i of bits(d, [id]).variables) {
      const lo = d.fix(id, i, false),
        hi = d.fix(id, i, true);
      const xor = d.or(d.and(lo, d.not(hi)), d.and(hi, d.not(lo)));
      deltas[i] = d.or(deltas[i], xor);
    }
  }
  return deltas;
}

// Existentially select a reachable assignment for all coordinates other
// than the one varied in a cofactor. Output bits denote deviations from
// the default, which is present on insertion-only coordinates.
export function keys(d, deltas, policy) {
  equal(policy.length, deltas.length);
  ok(policy.every((p) => ["-", "+", "*"].includes(p)));
  const memo = new Map([
    [0, 0],
    [1, 1],
  ]);
  function close(id) {
    if (memo.has(id)) {
      return memo.get(id);
    }
    const [i, l, h] = d.read(id),
      lo = close(l),
      hi = close(h),
      both = d.or(lo, hi);
    const answer = d.branch(
      i,
      policy[i] === "-" ? lo : both,
      policy[i] === "+" ? hi : both
    );
    memo.set(id, answer);
    return answer;
  }
  return deltas.map((v, i) =>
    d.and(close(v), d.branch(i, ...(policy[i] === "+" ? [1, 0] : [0, 1])))
  );
}
export function gap(d, from, to) {
  equal(from.length, to.length);
  return to
    .map((t, i) => d.and(t, d.not(from[i])))
    .reduce((a, b) => d.or(a, b), 0);
}
export function compile(input, questions = []) {
  const m = ground(input, questions),
    n = input.optional.length;
  const d = new Families(() => {});
  const truth = m.atoms.map((_, i) =>
    i < n ? d.branch(i, 0, 1) : Number(i < m.sources)
  );
  const won = winners(m, d, truth);
  const applications = m.atoms.map(() => []);
  for (const [i, app] of m.apps.entries()) {
    applications[app.head].push(i);
  }
  function observe(root) {
    const proof = proofBits(m, d, truth, won, root);
    const answer = influence(d, [truth[root]], n),
      evidence = influence(d, proof, n);
    function explain(state) {
      const selected = proof.slice(1).map((v) => d.contains(v, state));
      const seen = new Set();
      function tree(id, depth) {
        ok(depth <= m.atoms.length);
        const fact = m.atoms[id];
        if (id < m.sources) {
          return { fact, given: true };
        }
        const choices = applications[id].filter((i) => selected[i]);
        equal(choices.length, 1);
        seen.add(choices[0]);
        const { source, body } = m.apps[choices[0]];
        return {
          fact,
          rule: source,
          because: body.map((x) => tree(x, depth + 1)),
        };
      }
      const reason = d.contains(proof[0], state) ? tree(root, 0) : null;
      equal(selected.filter(Boolean).length, seen.size);
      return reason;
    }
    return { proof, answer, evidence, explain };
  }
  return { ...m, d, truth, won, observe };
}
