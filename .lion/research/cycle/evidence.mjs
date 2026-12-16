// The basis comes from the client, separate from the proof. Inputs use
// contiguous indices and the complete set of named transitions.
import { isDeepStrictEqual as equal } from "node:util";
import { progress } from "./questions.mjs";

function firsts(xs) {
  return [...new Set(xs)];
}
function complete(xs) {
  return Array.isArray(xs) && Array.from(xs).every((x) => x !== undefined);
}

// Replay each step directly on the intended graph. Fairness is checked only
// on the repeated part. Count action occurrences that change state.
export function lasso(s, o, trace) {
  if (!trace || trace.kind !== "lasso") {
    return false;
  }
  const { prefix, cycle, prefixActions: a, cycleActions: b } = trace;
  if (
    !([prefix, cycle, a, b].every(complete) && cycle.length) ||
    prefix.length !== a.length + 1 ||
    cycle.length !== b.length
  ) {
    return false;
  }
  if (!s.initial.includes(prefix[0]) || prefix.at(-1) !== cycle[0]) {
    return false;
  }
  const witness = (x, y, label) =>
    s.edges.some((e) => e.from === x && e.to === y && label === e.action) ||
    (x === y &&
      o.stuttering &&
      label === "stutter" &&
      !s.edges.some((e) => e.from === x && e.to === x));
  if (!a.every((label, i) => witness(prefix[i], prefix[i + 1], label))) {
    return false;
  }
  if (
    !b.every((label, i) =>
      witness(cycle[i], cycle[(i + 1) % cycle.length], label)
    )
  ) {
    return false;
  }
  if (cycle.some((x) => s.qIndices.includes(x))) {
    return false;
  }
  let pending = false;
  for (const x of prefix) {
    if (s.pIndices.includes(x)) {
      pending = true;
    }
    if (s.qIndices.includes(x)) {
      pending = false;
    }
  }
  if (!(pending || cycle.some((x) => s.pIndices.includes(x)))) {
    return false;
  }
  for (const label of [...o.wf, ...o.sf]) {
    if (
      b.some(
        (x, i) => x === label && cycle[i] !== cycle[(i + 1) % cycle.length]
      )
    ) {
      continue;
    }
    const disabled = cycle.filter(
      (x) =>
        !s.edges.some((e) => e.action === label && e.from === x && e.to !== x)
    );
    if (
      !disabled.length ||
      (o.sf.includes(label) && disabled.length !== cycle.length)
    ) {
      return false;
    }
  }
  return true;
}

export function basis(s, o) {
  const reachable = new Set(s.initial);
  for (const x of reachable) {
    for (const e of s.edges) {
      if (e.from === x) {
        reachable.add(e.to);
      }
    }
  }
  const selected = s.edges.filter((e) => reachable.has(e.from));
  const actions = firsts(selected.map((e) => e.action));
  return {
    kind: "liveness",
    proved: true,
    holds: true,
    checkedStates: s.states.length,
    checkedTransitions: selected.length,
    actions,
    edges: selected.map((e) => [e.from, actions.indexOf(e.action), e.to]),
    initial: s.initial,
    pIndices: s.pIndices,
    qIndices: s.qIndices,
    stuttering: o.stuttering,
    wf: firsts(o.wf),
    sf: firsts(o.sf),
  };
}
// Only claim and basis fields are interpreted. No authentication of search
// diagnostics such as the order in which components were eliminated.
export function verifies(s, o, cert) {
  if (!(cert && s.states.every((x, i) => x === i))) {
    return false;
  }
  return (
    Object.entries(basis(s, o)).every(
      ([k, v]) => Object.hasOwn(cert, k) && equal(cert[k], v)
    ) && progress(s, o).holds
  );
}
