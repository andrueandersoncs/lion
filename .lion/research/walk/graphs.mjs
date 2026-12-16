import invariant from "node:assert/strict";
import { isDeepStrictEqual as equal } from "node:util";
import { stronglyConnected } from "../../../packages/core/src/logic/strata.ts";
import { components } from "./walk.mjs";

// A small graph oracle independent of discovery order or low links. Recompute
// the reachable set of every reachable vertex by closing under outgoing edges.
export function isPartition(seeds, edges, groups) {
  function closure(starts) {
    const reached = new Set(starts);
    for (const source of reached) {
      for (const target of edges.get(source) ?? []) {
        reached.add(target);
      }
    }
    return reached;
  }
  const owner = new Map();
  if (!Array.isArray(groups)) {
    return false;
  }
  for (const group of groups) {
    if (!Array.isArray(group) || group.length === 0) {
      return false;
    }
    for (const key of group) {
      if (owner.has(key)) {
        return false;
      }
      owner.set(key, group);
    }
  }
  const reachable = closure(seeds);
  const paths = new Map();
  for (const key of reachable) {
    if (!owner.has(key)) {
      return false;
    }
    paths.set(key, closure([key]));
  }
  for (const [a, fromA] of paths) {
    for (const [b, fromB] of paths) {
      if ((owner.get(a) === owner.get(b)) !== (fromA.has(b) && fromB.has(a))) {
        return false;
      }
    }
  }
  return owner.size === paths.size;
}

function observe(run, seeds, edges) {
  const calls = [];
  try {
    const groups = run(seeds.values(), (key) => {
      calls.push(key);
      return edges.get(key) ?? [];
    });
    return { calls, groups };
  } catch (error) {
    return { calls, error: String(error) };
  }
}

function deep(ring) {
  const keys = Array.from({ length: 30_000 }, (_, i) => String(i));
  const edges = new Map(
    keys.map((key, i) => [
      key,
      Object.freeze(
        i + 1 === keys.length && !ring ? [] : [keys[(i + 1) % keys.length]]
      ),
    ])
  );
  const result = ring ? [keys.toReversed()] : keys.toReversed().map((x) => [x]);
  function run(fn) {
    const { calls, groups, error } = observe(fn, ["0"], edges);
    return {
      calls: calls.length,
      ordered: equal(calls, keys),
      exact: equal(groups, result),
      ...(error ? { error } : {}),
    };
  }
  return { native: run(stronglyConnected), candidate: run(components) };
}

export function graphs() {
  const keys = ["0", "1", "2", "3"];
  const differences = [];
  let member = 0;
  let component = 0;
  let calls = 0;
  let first = null;
  const graphs = 2 ** (keys.length ** 2);
  // Bit 4*i+j is i -> j. Both seed order and row order are ascending.
  for (let mask = 0; mask < graphs; mask++) {
    const edges = new Map(
      keys.map((key, i) => [
        key,
        Object.freeze(keys.filter((_, j) => mask & (1 << (4 * i + j)))),
      ])
    );
    const native = observe(stronglyConnected, keys, edges);
    const candidate = observe(components, keys, edges);
    calls += candidate.calls.length;
    const reference = native.groups;
    const changedMembers = reference.map((xs) => xs.toReversed());
    member += Number(!equal(reference, changedMembers));
    component += Number(!equal(reference, reference.toReversed()));
    const partition = isPartition(keys, edges, reference);
    const candidatePartition = isPartition(keys, edges, candidate.groups);
    const exact = equal(reference, candidate.groups);
    const order = equal(native.calls, candidate.calls);
    if (
      !(
        partition &&
        candidatePartition &&
        exact &&
        order &&
        keys.every((key) => native.calls.includes(key)) &&
        native.calls.length === 4
      )
    ) {
      differences.push(mask);
      first ??= {
        mask,
        native,
        candidate,
        exact,
        order,
        partition,
        candidatePartition,
      };
    }
  }
  const line = deep(false);
  const ring = deep(true);
  const long = [line, ring].every((row) =>
    [row.native, row.candidate].every((run) => run.ordered && run.exact)
  );
  const mismatches = differences.length;
  return {
    graphs,
    all: mismatches === 0 && long,
    member,
    component,
    calls,
    mismatches,
    differences,
    first,
    line,
    ring,
  };
}

if (import.meta.main) {
  const result = graphs();
  console.log(JSON.stringify(result));
  invariant.equal(result.graphs, 65_536);
  invariant.ok(result.all && result.member && result.component);
}
