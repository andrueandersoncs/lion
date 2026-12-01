// Generated from specs/mod-graph.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `graph/*` algorithms: Dijkstra, A*, BFS/DFS, Tarjan SCC, PageRank, Brandes betweenness, MST, and max-flow.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] binary heap parent/child index arithmetic inverts left and right child indices for all non-negative integers (proved: true, proof/valid?: true)
 */

import { defineAlgorithm } from "@/logic/algorithms";
import { isNonNegativeInt } from "@/logic/query-options-kernel";
import { stronglyConnected as stronglyConnectedGroups } from "@/logic/strata";
import {
  addMapSet,
  compareValues,
  getMapMap,
  pushMap,
  valueKey,
} from "@/logic/terms";
import {
  heapLeft,
  heapParent,
  heapRight,
  isCyclicScc,
  pageRankBaseMass,
  prefersRoute,
  roundMicro,
} from "@/modules/graph-kernel";
import {
  add as addRat,
  compareNumbers,
  fromRational,
  isNumber,
  type LionNumber,
  multiply as mulRat,
  ONE as ONE_RAT,
  type Rational,
  sum,
  toRational,
  ZERO as ZERO_RAT,
} from "@/numbers/exact";

interface Edge {
  readonly from: unknown;
  readonly to: unknown;
  readonly weight: LionNumber;
}

interface Route {
  readonly cost: LionNumber;
  readonly node: unknown;
  readonly path: readonly unknown[];
}

type Row = readonly unknown[];

type WeightedAdj = readonly (readonly [number, LionNumber])[];

type InfluenceAdj = Map<
  string,
  { readonly to: string; readonly weight: Rational }[]
>;

type GraphSpec = readonly [
  key: string,
  weighted: boolean,
  extraInputs: readonly string[],
  columns: readonly string[],
  compute: (edges: readonly Edge[], ...rest: unknown[]) => Row[] | string,
];

const show = (value: unknown) => JSON.stringify(value);

/** Reads edges from tuples; weights come from a third column when asked. */
const readEdges = (
  name: string,
  tuples: readonly Row[],
  weighted: boolean
): Edge[] | string => {
  const edges: Edge[] = [];
  for (const tuple of tuples) {
    if (tuple.length < 2) {
      return `${name} needs a relation with at least two columns, from and to.`;
    }
    const weight = weighted && tuple.length > 2 ? tuple[2] : 1;
    if (!isNumber(weight) || compareNumbers(weight, 0) < 0) {
      return `${name} needs weights of at least 0 in the third column, but found ${show(weight)}.`;
    }
    edges.push({ from: tuple[0], to: tuple[1], weight });
  }
  return edges;
};

/** Every node mentioned by an edge, sorted, with key-to-node and key-to-index maps. */
const indexedNodes = (edges: readonly Edge[]) => {
  const byKey = new Map<string, unknown>();
  for (const { from, to } of edges) {
    byKey.set(valueKey(from), from);
    byKey.set(valueKey(to), to);
  }
  const nodes = [...byKey.values()].sort(compareValues);
  const keys = nodes.map(valueKey);
  const index = new Map(keys.map((k, at) => [k, at]));
  return { byKey, index, keys, nodes };
};

const adjacency = (edges: readonly Edge[]) => {
  const out = new Map<string, Edge[]>();
  for (const edge of edges) {
    pushMap(out, valueKey(edge.from), edge);
  }
  return out;
};

const targetSets = (edges: readonly Edge[], bothWays = false) => {
  const out = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    const u = valueKey(from);
    const v = valueKey(to);
    addMapSet(out, u, v);
    if (bothWays) {
      addMapSet(out, v, u);
    }
  }
  return out;
};

const shorter = (a: Route, b: Route) => {
  const order = compareNumbers(a.cost, b.cost);
  return prefersRoute(order, order === 0 ? compareValues(a.path, b.path) : 0);
};

/** Dijkstra's algorithm from one start node, in order of cost. */
const shortestPath = (edges: readonly Edge[], start: unknown) => {
  const out = adjacency(edges);
  const best = new Map<string, Route>();
  const settled = new Set<string>();
  const rows: Row[] = [];
  const queue = new Heap<Route>(shorter);
  const first: Route = { cost: 0, node: start, path: [start] };
  best.set(valueKey(start), first);
  queue.push(first);
  for (let route = queue.pop(); route !== undefined; route = queue.pop()) {
    const key = valueKey(route.node);
    if (settled.has(key) || best.get(key) !== route) {
      continue;
    }
    settled.add(key);
    rows.push([route.node, route.cost, route.path]);
    for (const edge of out.get(key) ?? []) {
      const next = {
        cost: sum(route.cost, edge.weight),
        node: edge.to,
        path: [...route.path, edge.to],
      };
      const target = valueKey(edge.to);
      const known = best.get(target);
      if (
        !settled.has(target) &&
        (known === undefined || shorter(next, known))
      ) {
        best.set(target, next);
        queue.push(next);
      }
    }
  }
  return rows;
};

/** PageRank with damping 0.85; dangling nodes share their rank evenly. */
const pageRank = (edges: readonly Edge[]) => {
  const { index, nodes } = indexedNodes(edges);
  const links = nodes.map(() => new Set<number>());
  for (const { from, to } of edges) {
    links[index.get(valueKey(from)) ?? 0]?.add(index.get(valueKey(to)) ?? 0);
  }
  const count = nodes.length;
  let rank: number[] = nodes.map(() => 1 / count);
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    const dangling = rank.reduce(
      (total, value, at) => (links[at]?.size === 0 ? total + value : total),
      0
    );
    const base = pageRankBaseMass(DAMPING, dangling, count);
    const next = nodes.map(() => base);
    for (const [at, targets] of links.entries()) {
      for (const target of targets) {
        next[target] =
          (next[target] ?? 0) + (DAMPING * (rank[at] ?? 0)) / targets.size;
      }
    }
    const change = next.reduce(
      (total, value, at) => total + Math.abs(value - (rank[at] ?? 0)),
      0
    );
    rank = next;
    if (change < TOLERANCE) {
      break;
    }
  }
  return nodes.map((node, at) => [node, roundMicro(rank[at] ?? 0)]);
};

const sccComponents = (edges: readonly Edge[], bothWays = false) => {
  const { byKey, keys, nodes } = indexedNodes(edges);
  const targets = targetSets(edges, bothWays);
  const sccs = stronglyConnectedGroups(keys, (key) => [
    ...(targets.get(key) ?? []),
  ]);
  return { byKey, nodes, sccs, targets };
};

/** Groups nodes that reach each other, and names each group after its smallest member. With `bothWays` every edge can be followed backwards too, which makes the groups the connected components. */
const groups = (bothWays: boolean) => (edges: readonly Edge[]) => {
  const { byKey, nodes, sccs } = sccComponents(edges, bothWays);
  const owner = new Map<string, unknown>();
  for (const members of sccs) {
    const smallest = members.map((k) => byKey.get(k)).sort(compareValues)[0];
    for (const member of members) {
      owner.set(member, smallest);
    }
  }
  return nodes.map((node) => [node, owner.get(valueKey(node))]);
};

const kahnSort = <T>(
  inDegree: Map<string, number>,
  ready: { pop(): T | undefined; push(item: T): unknown },
  keyOf: (item: T) => string,
  neighborsOf: (key: string) => readonly T[]
): T[] => {
  const order: T[] = [];
  for (let item = ready.pop(); item !== undefined; item = ready.pop()) {
    order.push(item);
    for (const next of neighborsOf(keyOf(item))) {
      const k = keyOf(next);
      const left = (inDegree.get(k) ?? 1) - 1;
      inDegree.set(k, left);
      if (left === 0) {
        ready.push(next);
      }
    }
  }
  return order;
};

/** Kahn's algorithm; among nodes that are ready, the smaller comes first. */
const topologicalNodes = (name: string, edges: readonly Edge[]) => {
  const { keys, nodes } = indexedNodes(edges);
  const out = adjacency(edges);
  const waiting = new Map(keys.map((k) => [k, 0]));
  for (const { to } of edges) {
    const k = valueKey(to);
    waiting.set(k, (waiting.get(k) ?? 0) + 1);
  }
  const ready = new Heap<unknown>((a, b) => compareValues(a, b) < 0);
  for (const node of nodes) {
    if (waiting.get(valueKey(node)) === 0) {
      ready.push(node);
    }
  }
  const ordered = kahnSort(waiting, ready, valueKey, (k) =>
    (out.get(k) ?? []).map((e) => e.to)
  );
  if (ordered.length < nodes.length) {
    const stuck = nodes.filter(
      (node) => (waiting.get(valueKey(node)) ?? 0) > 0
    );
    return `${name} found a cycle among ${(stuck.slice(0, 5).map(show)).join(", ")}${stuck.length > 5 ? ", …" : ""}.`;
  }
  return ordered;
};

const topologicalOrder = (edges: readonly Edge[]) => {
  const ordered = topologicalNodes("graph/topologicalOrder", edges);
  return typeof ordered === "string"
    ? ordered
    : ordered.map((node, position) => [node, position]);
};

/** Finds the canonical shortest directed cycle starting and ending at `start` inside `members`, breaking ties by `compareValues`. */
const shortestCycleFrom = (
  start: unknown,
  startKey: string,
  members: ReadonlySet<string>,
  out: ReadonlyMap<string, readonly Edge[]>
): readonly unknown[] => {
  const visited = new Set<string>();
  const queue: { readonly key: string; readonly path: readonly unknown[] }[] = [
    { key: startKey, path: [start] },
  ];
  for (const current of queue) {
    const nextEdges = [...(out.get(current.key) ?? [])]
      .filter((edge) => members.has(valueKey(edge.to)))
      .sort((a, b) => compareValues(a.to, b.to));
    for (const edge of nextEdges) {
      const nextKey = valueKey(edge.to);
      const nextPath = [...current.path, edge.to];
      if (nextKey === startKey) {
        return nextPath;
      }
      if (!visited.has(nextKey)) {
        visited.add(nextKey);
        queue.push({ key: nextKey, path: nextPath });
      }
    }
  }
  return [start, start];
};

/** One canonical shortest directed cycle per cyclic strongly connected component (including self-loops), named after the component's smallest node. Returns no rows on an acyclic graph. */
const cycles = (edges: readonly Edge[]) => {
  const { byKey, sccs, targets } = sccComponents(edges);
  const out = adjacency(edges);
  const rows: Row[] = [];
  for (const memberKeys of sccs) {
    const hasCycle = isCyclicScc(
      memberKeys.length,
      memberKeys.length === 1 &&
        Boolean(
          targets.get(memberKeys[0] as string)?.has(memberKeys[0] as string)
        )
    );
    if (!hasCycle) {
      continue;
    }
    const members = new Set(memberKeys);
    const smallest = memberKeys
      .map((key) => byKey.get(key))
      .sort(compareValues)[0];
    rows.push([
      smallest,
      shortestCycleFrom(smallest, valueKey(smallest), members, out),
    ]);
  }
  return rows.sort((a, b) => compareValues(a[0], b[0]));
};

/** Reachability sets for a DAG, built in reverse topological order. */
const dagReach = (
  ordered: readonly unknown[],
  uniqueOut: ReadonlyMap<string, ReadonlySet<string>>
) => {
  const reach = new Map<string, Set<string>>();
  for (let at = ordered.length - 1; at >= 0; at -= 1) {
    const u = valueKey(ordered[at]);
    const reached = new Set<string>();
    for (const v of uniqueOut.get(u) ?? []) {
      reached.add(v);
      for (const w of reach.get(v) ?? []) {
        reached.add(w);
      }
    }
    reach.set(u, reached);
  }
  return reach;
};

const isRedundantEdge = (
  neighbors: ReadonlySet<string>,
  v: string,
  reach: ReadonlyMap<string, ReadonlySet<string>>
) => {
  for (const w of neighbors) {
    if (w !== v && reach.get(w)?.has(v)) {
      return true;
    }
  }
  return false;
};

/** The unique minimal edge set of a DAG with the same reachability: keeps each distinct edge (u, v) that has no directed path of length >= 2 from u to v. */
const transitiveReduction = (edges: readonly Edge[]) => {
  const ordered = topologicalNodes("graph/transitiveReduction", edges);
  if (typeof ordered === "string") {
    return ordered;
  }
  const byKey = new Map(ordered.map((node) => [valueKey(node), node]));
  const uniqueOut = targetSets(edges);
  const reach = dagReach(ordered, uniqueOut);
  const rows: Row[] = [];
  for (const [u, neighbors] of uniqueOut) {
    for (const v of neighbors) {
      if (!isRedundantEdge(neighbors, v, reach)) {
        rows.push([byKey.get(u), byKey.get(v)]);
      }
    }
  }
  return rows.sort(compareValues);
};

/** Minimum-weight deduplicated edge table keyed by canonical node keys. */
const minEdgeMap = (edges: readonly Edge[], skipSelfLoops: boolean) => {
  const map = new Map<
    string,
    Map<string, { readonly to: unknown; readonly weight: LionNumber }>
  >();
  for (const { from, to, weight } of edges) {
    const fromKey = valueKey(from);
    const toKey = valueKey(to);
    if (skipSelfLoops && fromKey === toKey) {
      continue;
    }
    const row = getMapMap(map, fromKey);
    const known = row.get(toKey);
    if (known === undefined || compareNumbers(weight, known.weight) < 0) {
      row.set(toKey, { to, weight });
    }
  }
  return map;
};

/** Minimum-weight adjacency list for indexed nodes, ignoring self-loops. */
const weightedAdjacency = (
  keys: readonly string[],
  index: ReadonlyMap<string, number>,
  edges: readonly Edge[]
): readonly WeightedAdj[] => {
  const minEdge = minEdgeMap(edges, true);
  return keys.map((k) =>
    [...(minEdge.get(k)?.entries() ?? [])]
      .map(
        ([toKey, { weight }]) => [index.get(toKey) as number, weight] as const
      )
      .sort(([a], [b]) => a - b)
  );
};

/** Single-source shortest-path DAG and counts for Brandes's algorithm. */
const brandesSearch = (
  s: number,
  count: number,
  out: readonly WeightedAdj[]
) => {
  const stack: number[] = [];
  const pred: number[][] = Array.from({ length: count }, () => []);
  const sigma = new Array<number>(count).fill(0);
  const dist: (LionNumber | undefined)[] = new Array(count);
  const settled = new Uint8Array(count);
  sigma[s] = 1;
  dist[s] = 0;
  const queue = new Heap<{ readonly node: number; readonly cost: LionNumber }>(
    (a, b) => prefersRoute(compareNumbers(a.cost, b.cost), a.node - b.node)
  );
  queue.push({ node: s, cost: 0 });
  for (let item = queue.pop(); item !== undefined; item = queue.pop()) {
    const v = item.node;
    if (settled[v] === 1) {
      continue;
    }
    settled[v] = 1;
    stack.push(v);
    const dv = dist[v] as LionNumber;
    for (const [w, weight] of out[v] ?? []) {
      if (settled[w] === 1) {
        continue;
      }
      const alt = sum(dv, weight);
      const known = dist[w];
      const cmp = known === undefined ? -1 : compareNumbers(alt, known);
      if (cmp < 0) {
        dist[w] = alt;
        sigma[w] = sigma[v] as number;
        pred[w] = [v];
        queue.push({ node: w, cost: alt });
      } else if (cmp === 0) {
        sigma[w] = (sigma[w] as number) + (sigma[v] as number);
        pred[w]?.push(v);
      }
    }
  }
  return { stack, pred, sigma };
};

/** Directed betweenness centrality by Brandes's algorithm. A third edge column is the non-negative weight; without one each edge costs 1. */
const betweenness = (edges: readonly Edge[]) => {
  const { index, keys, nodes } = indexedNodes(edges);
  const count = nodes.length;
  const out = weightedAdjacency(keys, index, edges);
  const centrality = new Array<number>(count).fill(0);
  for (let s = 0; s < count; s += 1) {
    const { stack, pred, sigma } = brandesSearch(s, count, out);
    const delta = new Array<number>(count).fill(0);
    for (let at = stack.length - 1; at >= 0; at -= 1) {
      const w = stack[at] as number;
      const coeff = (1 + (delta[w] as number)) / (sigma[w] as number);
      for (const v of pred[w] ?? []) {
        delta[v] = (delta[v] as number) + (sigma[v] as number) * coeff;
      }
      if (w !== s) {
        centrality[w] = (centrality[w] as number) + (delta[w] as number);
      }
    }
  }
  return nodes.map((node, at) => [node, roundMicro(centrality[at] ?? 0)]);
};

/** Shortest hop distances from `start` following directed edges. */
const bfsDistances = (
  start: unknown,
  out: ReadonlyMap<string, readonly Edge[]>
) => {
  const startKey = valueKey(start);
  const dist = new Map<string, number>([[startKey, 0]]);
  const byKey = new Map<string, unknown>([[startKey, start]]);
  const queue: string[] = [startKey];
  for (const current of queue) {
    const nextDist = (dist.get(current) as number) + 1;
    for (const edge of out.get(current) ?? []) {
      const nextKey = valueKey(edge.to);
      if (!dist.has(nextKey)) {
        dist.set(nextKey, nextDist);
        byKey.set(nextKey, edge.to);
        queue.push(nextKey);
      }
    }
  }
  return { byKey, dist };
};

/** Lowest (most specific) common ancestors of `a` and `b` in a DAG, following edges from child to parent, with shortest hop distances from `a` and `b`. */
const lca = (edges: readonly Edge[], a: unknown, b: unknown) => {
  const ordered = topologicalNodes("graph/lca", edges);
  if (typeof ordered === "string") {
    return ordered;
  }
  const out = adjacency(edges);
  const fromA = bfsDistances(a, out);
  const fromB = bfsDistances(b, out);
  const commonKeys = [...fromA.dist.keys()].filter((key) =>
    fromB.dist.has(key)
  );
  if (commonKeys.length === 0) {
    return [];
  }
  const reach = dagReach(ordered, targetSets(edges));
  const rows: Row[] = [];
  for (const candidate of commonKeys) {
    const dominated = commonKeys.some(
      (other) => other !== candidate && reach.get(other)?.has(candidate)
    );
    if (!dominated) {
      rows.push([
        fromA.byKey.get(candidate),
        fromA.dist.get(candidate),
        fromB.dist.get(candidate),
      ]);
    }
  }
  return rows.sort((x, y) => compareValues(x[0], y[0]));
};

/** Deduplicated outgoing edges per node with minimum weight for parallel edges, sorted canonically by target node. */
const minOutgoing = (edges: readonly Edge[]) =>
  new Map(
    [...minEdgeMap(edges, false)].map(([fromKey, targets]) => [
      fromKey,
      [...targets.entries()]
        .map(([key, item]) => ({ key, ...item }))
        .sort((x, y) => compareValues(x.to, y.to)),
    ])
  );

/** All cycle-free directed paths from `start` to `end` of at most `maxHops` edges, with optional non-negative 3rd-column edge weights. */
const simplePaths = (
  edges: readonly Edge[],
  start: unknown,
  end: unknown,
  maxHops: unknown
) => {
  if (!isNonNegativeInt(maxHops)) {
    return `graph/simplePaths needs a whole number of at least 0 for maxHops, but found ${show(maxHops)}.`;
  }
  const startKey = valueKey(start);
  const endKey = valueKey(end);
  const out = minOutgoing(edges);
  const rows: Row[] = [];
  const visited = new Set<string>([startKey]);
  const path: unknown[] = [start];
  let exceeded = false;
  const dfs = (currentKey: string, hops: number, cost: LionNumber) => {
    if (exceeded) {
      return;
    }
    if (currentKey === endKey) {
      if (rows.length >= MAX_SIMPLE_PATHS) {
        exceeded = true;
        return;
      }
      rows.push([cost, [...path]]);
      return;
    }
    if (hops >= maxHops) {
      return;
    }
    for (const next of out.get(currentKey) ?? []) {
      if (visited.has(next.key)) {
        continue;
      }
      visited.add(next.key);
      path.push(next.to);
      dfs(next.key, hops + 1, sum(cost, next.weight));
      path.pop();
      visited.delete(next.key);
      if (exceeded) {
        return;
      }
    }
  };
  dfs(startKey, 0, 0);
  if (exceeded) {
    return `graph/simplePaths found more than ${MAX_SIMPLE_PATHS} paths; lower maxHops to bound the search.`;
  }
  return rows.sort((a, b) => {
    const order = compareNumbers(a[0] as LionNumber, b[0] as LionNumber);
    return order === 0 ? compareValues(a[1], b[1]) : order;
  });
};

/** Deterministic iterative DFS producing reverse postorder and predecessor sets. */
const reachableRpo = (
  startKey: string,
  start: unknown,
  out: ReadonlyMap<
    string,
    readonly { readonly key: string; readonly to: unknown }[]
  >
) => {
  const byKey = new Map<string, unknown>([[startKey, start]]);
  const postorder: string[] = [];
  const seen = new Set<string>([startKey]);
  const preds = new Map<string, Set<string>>();
  const stack: { key: string; at: number }[] = [{ key: startKey, at: 0 }];
  while (stack.length > 0) {
    const top = stack.at(-1) as { key: string; at: number };
    const neighbors = out.get(top.key) ?? [];
    if (top.at >= neighbors.length) {
      stack.pop();
      postorder.push(top.key);
      continue;
    }
    const next = neighbors[top.at] as (typeof neighbors)[number];
    top.at += 1;
    byKey.set(next.key, next.to);
    addMapSet(preds, next.key, top.key);
    if (!seen.has(next.key)) {
      seen.add(next.key);
      stack.push({ key: next.key, at: 0 });
    }
  }
  return { byKey, preds, rpo: [...postorder].reverse() };
};

const intersectDom = (idom: readonly number[], a: number, b: number) => {
  let f1 = a;
  let f2 = b;
  while (f1 !== f2) {
    while (f1 > f2) {
      f1 = idom[f1] as number;
    }
    while (f2 > f1) {
      f2 = idom[f2] as number;
    }
  }
  return f1;
};

const stepIdom = (
  idom: readonly number[],
  rpoIndex: ReadonlyMap<string, number>,
  predKeys: ReadonlySet<string> | undefined
) => {
  let nextIdom = -1;
  for (const predKey of predKeys ?? []) {
    const predAt = rpoIndex.get(predKey);
    if (predAt !== undefined && idom[predAt] !== -1) {
      nextIdom =
        nextIdom === -1 ? predAt : intersectDom(idom, predAt, nextIdom);
    }
  }
  return nextIdom;
};

/** Immediate dominator tree for every node reachable from `start` (excluding `start` itself, so the output edges form a rooted tree DAG). Uses the Cooper–Harvey–Kennedy iterative algorithm on deterministic RPO. */
const dominators = (edges: readonly Edge[], start: unknown) => {
  const { byKey, preds, rpo } = reachableRpo(
    valueKey(start),
    start,
    minOutgoing(edges)
  );
  const rpoIndex = new Map(rpo.map((key, at) => [key, at]));
  const idom = new Array<number>(rpo.length).fill(-1);
  idom[0] = 0;
  let changed = true;
  while (changed) {
    changed = false;
    for (let at = 1; at < rpo.length; at += 1) {
      const nextIdom = stepIdom(idom, rpoIndex, preds.get(rpo[at] as string));
      if (nextIdom !== -1 && idom[at] !== nextIdom) {
        idom[at] = nextIdom;
        changed = true;
      }
    }
  }
  const rows: Row[] = [];
  for (let at = 1; at < rpo.length; at += 1) {
    rows.push([
      byKey.get(rpo[at] as string),
      byKey.get(rpo[idom[at] as number] as string),
    ]);
  }
  return rows.sort((a, b) => compareValues(a[0], b[0]));
};

const addTotal = (
  totals: Map<string, Rational>,
  node: string,
  delta: Rational
): void => {
  totals.set(node, addRat(totals.get(node) ?? ZERO_RAT, delta));
};

const collectReachableSubgraph = (
  out: ReadonlyMap<string, readonly Edge[]>,
  startKey: string,
  start: unknown
): {
  readonly byKey: Map<string, unknown>;
  readonly inDegree: Map<string, number>;
  readonly reachable: Set<string>;
  readonly subOut: InfluenceAdj;
} => {
  const byKey = new Map<string, unknown>([[startKey, start]]);
  const reachable = new Set<string>([startKey]);
  const inDegree = new Map<string, number>([[startKey, 0]]);
  const subOut: InfluenceAdj = new Map([[startKey, []]]);
  const queue: string[] = [startKey];
  for (const u of queue) {
    const uOut = subOut.get(u) as {
      readonly to: string;
      readonly weight: Rational;
    }[];
    for (const edge of out.get(u) ?? []) {
      const v = valueKey(edge.to);
      byKey.set(v, edge.to);
      uOut.push({ to: v, weight: toRational(edge.weight) });
      if (!reachable.has(v)) {
        reachable.add(v);
        subOut.set(v, []);
        queue.push(v);
      }
      inDegree.set(v, (inDegree.get(v) ?? 0) + 1);
    }
  }
  return { byKey, inDegree, reachable, subOut };
};

const kahnOrder = (
  inDegree: Map<string, number>,
  subOut: InfluenceAdj
): string[] => {
  const ready = [...inDegree]
    .filter(([, deg]) => deg === 0)
    .map(([node]) => node);
  return kahnSort(
    inDegree,
    ready,
    (k) => k,
    (k) => (subOut.get(k) ?? []).map((e) => e.to)
  );
};

const influenceAcyclic = (
  order: readonly string[],
  subOut: InfluenceAdj,
  startKey: string
): Map<string, Rational> => {
  const totals = new Map<string, Rational>();
  const flow = new Map<string, Rational>([[startKey, ONE_RAT]]);
  for (const u of order) {
    const fu = flow.get(u);
    if (fu === undefined) {
      continue;
    }
    for (const { to, weight } of subOut.get(u) ?? []) {
      const contrib = mulRat(fu, weight);
      addTotal(totals, to, contrib);
      addTotal(flow, to, contrib);
    }
  }
  return totals;
};

const influenceCyclic = (
  subOut: InfluenceAdj,
  startKey: string
): Map<string, Rational> | string => {
  const totals = new Map<string, Rational>();
  let visitedPaths = 0;
  const onPath = new Set<string>([startKey]);
  const dfs = (u: string, product: Rational): string | undefined => {
    for (const { to, weight } of subOut.get(u) ?? []) {
      visitedPaths += 1;
      if (visitedPaths > MAX_INFLUENCE_PATHS) {
        return `graph/influence exceeded ${MAX_INFLUENCE_PATHS} simple paths in a cyclic graph.`;
      }
      const next = mulRat(product, weight);
      if (to === startKey) {
        addTotal(totals, to, next);
        continue;
      }
      if (onPath.has(to)) {
        continue;
      }
      addTotal(totals, to, next);
      onPath.add(to);
      const err = dfs(to, next);
      onPath.delete(to);
      if (err !== undefined) {
        return err;
      }
    }
    return undefined;
  };
  return dfs(startKey, ONE_RAT) ?? totals;
};

/** Exact weighted influence propagation from `start`: sums the product of edge weights over every directed simple path from `start` to each reachable node. Uses O(V + E) exact rational DP on acyclic reachable subgraphs and exact cycle-avoiding simple-path summation when cycles exist. */
const influence = (edges: readonly Edge[], start: unknown): Row[] | string => {
  const out = adjacency(edges);
  const startKey = valueKey(start);
  const startOut = out.get(startKey);
  if (startOut === undefined || startOut.length === 0) {
    return [];
  }
  const { byKey, inDegree, reachable, subOut } = collectReachableSubgraph(
    out,
    startKey,
    start
  );
  const order = kahnOrder(inDegree, subOut);
  const totals =
    order.length === reachable.size
      ? influenceAcyclic(order, subOut, startKey)
      : influenceCyclic(subOut, startKey);
  if (typeof totals === "string") {
    return totals;
  }
  const rows: Row[] = [];
  for (const [k, weight] of totals) {
    rows.push([byKey.get(k), fromRational(weight)]);
  }
  return rows.sort((a, b) => compareValues(a[0], b[0]));
};

const graphAlgorithm = (
  name: string,
  weighted: boolean,
  extraInputs: readonly string[],
  columns: readonly string[],
  compute: (edges: readonly Edge[], ...rest: unknown[]) => Row[] | string
) =>
  defineAlgorithm({
    columns,
    inputs: [
      EDGES,
      ...extraInputs.map((input) => ({ kind: "value" as const, name: input })),
    ],
    name,
    run: ([tuples, ...rest]) => {
      const edges = readEdges(name, tuples as readonly Row[], weighted);
      return typeof edges === "string" ? edges : compute(edges, ...rest);
    },
  });

/** A binary heap ordered by `before`. */
class Heap<T> {
  private readonly items: T[] = [];

  private readonly before: (a: T, b: T) => boolean;

  constructor(before: (a: T, b: T) => boolean) {
    this.before = before;
  }

  get size() {
    return this.items.length;
  }

  push(item: T) {
    const { items } = this;
    items.push(item);
    let at = items.length - 1;
    while (at > 0) {
      const parent = heapParent(at);
      if (!this.before(items[at] as T, items[parent] as T)) {
        break;
      }
      [items[at], items[parent]] = [items[parent] as T, items[at] as T];
      at = parent;
    }
  }

  pop(): T | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last !== undefined) {
      items[0] = last;
      let at = 0;
      for (;;) {
        const left = heapLeft(at);
        const right = heapRight(at);
        let next = at;
        if (
          left < items.length &&
          this.before(items[left] as T, items[next] as T)
        ) {
          next = left;
        }
        if (
          right < items.length &&
          this.before(items[right] as T, items[next] as T)
        ) {
          next = right;
        }
        if (next === at) {
          break;
        }
        [items[at], items[next]] = [items[next] as T, items[at] as T];
        at = next;
      }
    }
    return top;
  }
}

const DAMPING = 0.85;

const MAX_ITERATIONS = 100;

const TOLERANCE = 1e-12;

const MAX_SIMPLE_PATHS = 10_000;

const MAX_INFLUENCE_PATHS = 50_000;

const EDGES = { kind: "relation", name: "edges" } as const;

const GRAPH_SPECS: readonly GraphSpec[] = [
  ["betweenness", true, [], ["node", "score"], betweenness],
  ["components", false, [], ["node", "component"], groups(true)],
  ["cycles", false, [], ["component", "cycle"], cycles],
  ["dominators", false, ["start"], ["node", "dominator"], dominators],
  ["influence", true, ["start"], ["to", "weight"], influence],
  ["lca", false, ["a", "b"], ["lca", "distA", "distB"], lca],
  ["pageRank", false, [], ["node", "rank"], pageRank],
  ["shortestPath", true, ["start"], ["to", "cost", "path"], shortestPath],
  [
    "simplePaths",
    true,
    ["start", "end", "maxHops"],
    ["cost", "path"],
    simplePaths,
  ],
  ["stronglyConnected", false, [], ["node", "component"], groups(false)],
  ["topologicalOrder", false, [], ["node", "position"], topologicalOrder],
  ["transitiveReduction", false, [], ["from", "to"], transitiveReduction],
];

export const module = {
  symbol: Symbol("graph"),
  ...Object.fromEntries(
    GRAPH_SPECS.map(([key, weighted, extraInputs, columns, compute]) => [
      key,
      graphAlgorithm(`graph/${key}`, weighted, extraInputs, columns, compute),
    ])
  ),
};
