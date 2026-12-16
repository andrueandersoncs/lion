// The scheduler provides ordered reachable answers, mutual reachability
// classes, and paths. Fairness constrains infinitely repeated changing edges.
import { components, path, walk } from "./walk.mjs";

function table(states, edges) {
  const rows = new Map(states.map((i) => [i, []]));
  for (const e of edges) {
    rows.get(e.from).push(e);
  }
  return (i) => rows.get(i);
}

function cycle(entry, vertices, edges, tasks) {
  let at = entry;
  const route = [];
  function take(e) {
    route.push(e);
    at = e.to;
  }
  function connect(to) {
    if (at !== to) {
      for (const e of path(walk([at], edges), to).edges) {
        take(e);
      }
    }
  }
  if (vertices.length !== 1) {
    for (const { hit, disabled } of tasks) {
      if (hit) {
        connect(hit.from);
        take(hit);
      } else {
        connect(disabled[0]);
      }
    }
  }
  if (!route.length) {
    take(edges(at)[0]);
  }
  connect(entry);
  return route;
}
const steps = (es) => es.map((e) => e.action);
function witness(s, reach, asked, vertices, edges, tasks) {
  const entry = vertices[0];
  const after = path(asked, entry);
  const before = path(reach, after.start);
  const first = before.edges.concat(after.edges);
  const lap = cycle(entry, vertices, edges, tasks);
  return {
    cycle: lap.map((e) => s.states[e.from]),
    cycleActions: steps(lap),
    kind: "lasso",
    prefix: [s.states[before.start], ...first.map((e) => s.states[e.to])],
    prefixActions: steps(first),
  };
}

export function ordered(s, options = {}, partition = components) {
  const wf = [...new Set(options.wf ?? [])],
    sf = [...new Set(options.sf ?? [])],
    stuttering = options.stuttering ?? true;
  const edges = table(
    s.states.map((_, i) => i),
    s.edges
  );
  const reach = walk(s.initial, edges);
  const goal = new Set(s.qIndices);
  const pending = (i) => reach.seen.has(i) && !goal.has(i);
  const asked = walk(s.pIndices.filter(pending), (i) =>
    edges(i).filter((e) => pending(e.to))
  );
  const eliminated = [];
  const requirements = [...new Set([...wf, ...sf])];
  function outgoing(u) {
    const row = edges(u);
    return stuttering && !row.some((e) => e.to === u)
      ? row.concat({ from: u, to: u, action: "stutter" })
      : row;
  }
  function examine(vertices) {
    const allowed = new Set(vertices);
    const within = (i) => outgoing(i).filter((e) => allowed.has(e.to));
    if (vertices.length === 1 && !within(vertices[0]).length) {
      return;
    }
    const changing = vertices.flatMap(within).filter((e) => e.from !== e.to);
    const tasks = new Map(
      requirements.map((a) => {
        const hit = changing.find((e) => e.action === a);
        const disabled = vertices.filter(
          (i) => !edges(i).some((e) => e.from !== e.to && e.action === a)
        );
        return [a, { hit, disabled }];
      })
    );
    for (const [rule, names] of [
      ["wf", wf],
      ["sf", sf],
    ]) {
      for (const action of names) {
        const { hit, disabled } = tasks.get(action);
        const fails =
          rule === "wf"
            ? disabled.length === 0
            : disabled.length < vertices.length;
        if (!hit && fails) {
          eliminated.push({ action, rule, size: vertices.length });
          return rule === "sf" ? seek(disabled) : undefined;
        }
      }
    }
    return witness(s, reach, asked, vertices, within, tasks.values());
  }
  function seek(vertices) {
    const allowed = new Set(vertices);
    const next = (i) =>
      outgoing(i)
        .map((e) => e.to)
        .filter((j) => allowed.has(j));
    for (const group of partition(vertices, next)) {
      const result = examine(group);
      if (result) {
        return result;
      }
    }
  }
  const bad = seek([...asked.seen.keys()]);
  if (bad) {
    return {
      checkedStates: reach.seen.size,
      checkedTransitions: s.edges.length,
      counterexample: bad,
      holds: false,
      kind: "liveness",
      proved: false,
    };
  }
  const indices = new Map(),
    rows = [];
  for (const { from, to, action } of s.edges) {
    if (!reach.seen.has(from)) {
      continue;
    }
    if (!indices.has(action)) {
      indices.set(action, indices.size);
    }
    rows.push([from, indices.get(action), to]);
  }
  return {
    actions: [...indices.keys()],
    checkedStates: s.states.length,
    checkedTransitions: rows.length,
    edges: rows,
    holds: true,
    initial: s.initial,
    kind: "liveness",
    pIndices: s.pIndices,
    proved: true,
    qIndices: s.qIndices,
    sccsEliminated: eliminated,
    sf,
    stuttering,
    wf,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(ordered(...JSON.parse(process.argv[2]))));
}
