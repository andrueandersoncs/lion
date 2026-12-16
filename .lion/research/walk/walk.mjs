// Every first visit records the reply which brought us here. A queued
// request runs after older work. Nested work finishes before its caller.
export function walk(seeds, next, nested = false) {
  const seen = new Map(),
    post = [],
    pending = [];
  let index = 0;
  function issue(v, from, edge, root) {
    pending.push({ v, from, edge, root });
  }
  function drain() {
    while (index < pending.length) {
      const request = nested ? pending.pop() : pending[index++];
      const { v, root } = request;
      if (request.remaining) {
        const part = request.remaining.next();
        if (part.done) {
          post.push(v);
        } else {
          pending.push(request);
          issue(part.value.to, v, part.value, root);
        }
        continue;
      }
      if (seen.has(v)) {
        continue;
      }
      seen.set(v, request);
      const edges = next(v);
      if (nested) {
        pending.push({ v, root, remaining: edges[Symbol.iterator]() });
      } else {
        for (const e of edges) {
          issue(e.to, v, e, root);
        }
      }
    }
  }
  for (const s of seeds) {
    issue(s, undefined, undefined, s);
    if (nested) {
      drain();
    }
  }
  drain();
  return { seen, post };
}
export function path({ seen }, end) {
  const out = [];
  let at = seen.get(end);
  while (at?.edge) {
    out.push(at.edge);
    at = seen.get(at.from);
  }
  if (!at) {
    throw new Error("No path");
  }
  return { start: at.v, edges: out.reverse() };
}

// Depth first at entry and exit. Transpose search yields the classes.
// Their public order comes from the original observations, including the
// order *inside* each class. Only the first pass calls targets.
export function components(nodes, targets) {
  const back = new Map();
  function* edges(v) {
    const row = targets(v);
    for (let i = 0; ; i++) {
      const to = row[i];
      if (to === undefined) {
        return;
      }
      if (!back.has(to)) {
        back.set(to, []);
      }
      back.get(to).push({ to: v });
      yield { to };
    }
  }
  const { seen, post } = walk(nodes, edges, true);
  const classes = walk(post.reverse(), (v) => back.get(v) ?? [], true).seen;
  const rows = new Map();
  for (const [node, { root }] of classes) {
    if (node === root) {
      rows.set(root, []);
    }
  }
  for (const node of seen.keys()) {
    rows.get(classes.get(node).root).push(node);
  }
  return Array.from(rows.values(), (row) => row.reverse()).reverse();
}
