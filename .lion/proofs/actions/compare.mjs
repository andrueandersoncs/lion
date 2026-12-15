import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";

const distinct = (labels) => new Set(labels).size;
const group = (keys) => {
  const first = new Map();
  return keys.map((key, i) => {
    const k = JSON.stringify(key);
    if (!first.has(k)) {
      first.set(k, i);
    }
    return first.get(k);
  });
};
// Round d compares all responses and observations through d requests.
// Including the preceding label makes each step a refinement.
export function refine({ states }) {
  const layers = [group(states.map((s) => s.view))];
  for (;;) {
    const before = layers.at(-1);
    const after = group(
      states.map((s, i) => [
        before[i],
        s.edges.map((e) => [e.out, before[e.to]]),
      ])
    );
    if (before.every((v, i) => v === after[i])) {
      break;
    }
    layers.push(after);
  }
  return { layers, reps: layers.at(-1), sizes: layers.map(distinct) };
}
// Work backwards from the earliest separation, choosing an input whose
// successors are already separated at a smaller depth.
export function predecessor({ states, actions }, layers, start, end) {
  let x = start,
    y = end;
  const d = layers.findIndex((level) => level[x] !== level[y]);
  if (d < 0) {
    return null;
  }
  const word = [];
  while (word.length < d) {
    const k = d - word.length - 1;
    let step = -1;
    for (let i = actions.length - 1; i >= 0; i--) {
      const a = states[x].edges[i],
        b = states[y].edges[i];
      if (!same(a.out, b.out) || layers[k][a.to] !== layers[k][b.to]) {
        step = i;
        break;
      }
    }
    ok(step >= 0);
    word.push(actions[step]);
    x = states[x].edges[step].to;
    y = states[y].edges[step].to;
  }
  return word;
}
// Independent breadth-first search on ordered pairs. If it exhausts the
// reachable pairs, every finite word gives the same observation trace.
export function separate({ states, actions }, a, b, mode = "full") {
  if (!same(states[a].view, states[b].view)) {
    return [];
  }
  const n = states.length,
    seen = new Set([a * n + b]);
  const queue = [[a, b, []]];
  for (const [x, y, word] of queue) {
    for (const [i, label] of actions.entries()) {
      const left = states[x].edges[i],
        right = states[y].edges[i];
      if (
        mode === "common" &&
        (left.out === "refused" || right.out === "refused")
      ) {
        continue;
      }
      const u = left.to,
        v = right.to;
      if (
        (mode !== "silent" && !same(left.out, right.out)) ||
        !same(states[u].view, states[v].view)
      ) {
        return [...word, label];
      }
      if (u === v || seen.has(u * n + v)) {
        continue;
      }
      seen.add(u * n + v);
      queue.push([u, v, [...word, label]]);
    }
  }
  return null;
}
export function quotient(machine, reps) {
  const ids = [...new Set(reps)];
  const map = reps.map((i) => ids.indexOf(i));
  const { name, actions } = machine;
  const project = ({ view, edges }) => ({
    view,
    edges: edges.map(({ out, to }) => ({ out, to: map[to] })),
  });
  const states = ids.map((i, j) => ({
    id: String(j),
    ...project(machine.states[i]),
  }));
  for (const [i, original] of machine.states.entries()) {
    const { view, edges } = states[map[i]];
    equal(project(original), { view, edges });
  }
  return { map, reduced: { name, actions, states } };
}
export function path(machine, i, word) {
  let s = machine.states[i];
  const events = [{ id: s.id, view: s.view }];
  for (const action of word) {
    const index = machine.actions.indexOf(action);
    ok(index >= 0);
    const edge = s.edges[index];
    s = machine.states[edge.to];
    events.push({ id: s.id, view: s.view, out: edge.out });
  }
  return events;
}
export const visible = (trace) => trace.map(({ id, ...o }) => o);
export function* pairs(m) {
  for (let i = 0; i < m.states.length; i++) {
    for (let j = i + 1; j < m.states.length; j++) {
      yield [i, j];
    }
  }
}
export const signature = (s) => [s.view, s.edges.map((e) => e.out)];
