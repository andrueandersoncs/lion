// A finite system of identified, ordered replies. Each vertex either returns
// an acceptable answer, or asks for a transition. A supplied graph must be
// the full list of replies for each of its states, not a partial search.
const has = (states, x) => states.includes(x);
function requireModel(test) {
  if (!test) {
    throw new TypeError("Bad graph or mode");
  }
}
function check(s, o) {
  const inside = (x) => has(s.states, x);
  requireModel(
    Array.isArray(s.states) && Array.from(s.states).every(Number.isSafeInteger)
  );
  requireModel(new Set(s.states).size === s.states.length);
  for (const list of [s.initial, s.pIndices, s.qIndices]) {
    requireModel(Array.isArray(list) && Array.from(list).every(inside));
  }
  requireModel(
    Array.isArray(s.edges) &&
      Array.from(s.edges).every(
        (e) =>
          e && inside(e.from) && inside(e.to) && typeof e.action === "string"
      )
  );
  for (const list of [o.wf, o.sf]) {
    requireModel(
      Array.isArray(list) &&
        Array.from(list).every((x) => typeof x === "string")
    );
  }
  requireModel(typeof o.stuttering === "boolean");
}

// The first layer is the postcondition. Store a reason and rank for each
// added answer. A blocked question contributes to neither observation.
export function proofs(states, edges, done, mode) {
  requireModel(["may", "must"].includes(mode));
  const reasons = new Map(
    states.filter((s) => has(done, s)).map((s) => [s, { rank: 0, via: [] }])
  );
  for (let rank = 1; ; rank++) {
    const layer = [];
    for (const v of states) {
      if (reasons.has(v)) {
        continue;
      }
      const next = edges.filter((e) => e.from === v);
      const good = next.filter((e) => reasons.has(e.to));
      if (!good.length || (mode === "must" && next.length !== good.length)) {
        continue;
      }
      layer.push([v, { rank, via: mode === "may" ? good.slice(0, 1) : good }]);
    }
    if (!layer.length) {
      return reasons;
    }
    for (const [v, r] of layer) {
      reasons.set(v, r);
    }
  }
}
function via(reason, start) {
  let x = start;
  const walk = [];
  while (reason.get(x).rank) {
    const [edge] = reason.get(x).via;
    walk.push(edge);
    x = edge.to;
  }
  return walk;
}
function connect(states, edges, starts, to) {
  const proof = proofs(states, edges, to, "may");
  for (const s of starts) {
    if (proof.has(s)) {
      return { s, path: via(proof, s) };
    }
  }
}
function* subsets(a, i = 0) {
  if (i === a.length) {
    yield [];
    return;
  }
  for (const xs of subsets(a, i + 1)) {
    yield xs;
    yield [a[i], ...xs];
  }
}
function fair(s, o, members, within) {
  const changed = (edges) => edges.filter((e) => e.from !== e.to);
  const taken = new Set(changed(within).map((e) => e.action));
  const enabled = (a, x) =>
    s.edges.some((e) => e.from === x && e.to !== x && e.action === a);
  return (
    o.wf.every((a) => taken.has(a) || members.some((x) => !enabled(a, x))) &&
    o.sf.every((a) => taken.has(a) || members.every((x) => !enabled(a, x)))
  );
}

// A finite bad execution can revisit the same state with different actions.
// Traverse every internal edge. Looking only for simple cycles loses answers.
function tour(xs, within) {
  const start = xs[0],
    path = [];
  let at = start;
  function move(to) {
    const result = connect(xs, within, [at], [to]);
    if (!result) {
      return false;
    }
    path.push(...result.path);
    at = to;
    return true;
  }
  for (const edge of within) {
    if (!move(edge.from)) {
      return;
    }
    path.push(edge);
    at = edge.to;
  }
  if (
    path.length &&
    move(start) &&
    xs.every((x) => path.some((e) => e.from === x))
  ) {
    return path;
  }
}

export function progress(system, options) {
  const s = system,
    o = options;
  check(s, o);
  const { states, edges, initial, pIndices: p, qIndices: q } = s;
  const graph = [...edges];
  if (o.stuttering) {
    for (const x of states) {
      if (!edges.some((e) => e.from === x && e.to === x)) {
        graph.push({ from: x, to: x, action: "stutter" });
      }
    }
  }
  const available = states.filter((x) => !has(q, x));
  const tail = graph.filter(
    (e) => has(available, e.from) && has(available, e.to)
  );
  const asks = p.filter(
    (x) => has(available, x) && connect(states, edges, initial, [x])
  );
  let tried = 0;
  for (const members of subsets(available)) {
    tried++;
    if (!members.length) {
      continue;
    }
    const entry = members[0];
    const access = connect(available, tail, asks, [entry]);
    if (!access) {
      continue;
    }
    const within = tail.filter(
      (e) => has(members, e.from) && has(members, e.to)
    );
    if (!fair(s, o, members, within)) {
      continue;
    }
    const lap = tour(members, within);
    if (!lap) {
      continue;
    }
    const before = connect(states, edges, initial, [access.s]);
    const prefix = [...before.path, ...access.path];
    return {
      holds: false,
      tried,
      counterexample: {
        kind: "lasso",
        prefix: [before.s, ...prefix.map((e) => e.to)],
        prefixActions: prefix.map((e) => e.action),
        cycle: lap.map((e) => e.from),
        cycleActions: lap.map((e) => e.action),
      },
    };
  }
  return { holds: true, tried };
}
export function answer(s, options = { wf: [], sf: [], stuttering: false }) {
  const evidence = progress(s, options);
  const answers = (mode) => [
    ...proofs(s.states, s.edges, s.qIndices, mode).keys(),
  ];
  return { may: answers("may"), must: answers("must"), progress: evidence };
}
if (import.meta.main) {
  const [s, o] = JSON.parse(process.argv[2]);
  console.log(JSON.stringify(answer(s, o)));
}
