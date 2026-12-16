// The same transition for one execution and for a family of edits.
// A probe can interrupt before it returns a witness.
function step(d, rest, { visible, match, error }) {
  const read = d.and(rest, visible);
  const fault = d.and(read, error);
  const hit = d.and(d.and(read, d.not(error)), match);
  return { read, hit, fault, rest: d.and(rest, d.not(d.or(hit, fault))) };
}

const bool = { and: (a, b) => a && b, or: (a, b) => a || b, not: (a) => !a };

// A probe returns a tagged result so even undefined can be a witness.
// An actual thrown exception ends this search before the next probe.
export function first(probes) {
  for (const probe of probes) {
    const answer = probe();
    const matched = answer?.matched;
    if (typeof matched !== "boolean") {
      throw new TypeError("Invalid probe");
    }
    if (step(bool, true, { visible: true, match: matched, error: false }).hit) {
      return { matched: true, answer: answer.answer };
    }
  }
  return { matched: false };
}

export function want(request, reply) {
  const matched = reply?.matched;
  if (
    (request !== "exhausted" && request !== "matched") ||
    typeof matched !== "boolean"
  ) {
    throw new TypeError("Invalid search question");
  }
  return (request === "matched") === matched;
}

// Both possible replies are reachable. Derive the sign once. If a match
// refutes the question, an upper target needs the lower child and vice versa.
export function direction(request) {
  const yes = want(request, first([() => ({ matched: true })]));
  if (yes === want(request, first([]))) {
    throw new TypeError("Constant search question");
  }
  return yes;
}

// All alternatives as sets of assignments. Rows are pure descriptions of
// occurrences. A fault in one assignment does not cancel any other one.
export function guarded(algebra, active, rows) {
  const demands = [],
    hits = [],
    faults = [];
  let rest = active;
  for (const row of rows) {
    const next = step(algebra, rest, row);
    demands.push(next.read);
    hits.push(next.hit);
    faults.push(next.fault);
    rest = next.rest;
  }
  return { demands, hits, faults, rest };
}

// Derive a fold over pure occurrence masks. The accumulated bit records a
// successful prefix. Each reachable prefix can be extended by either bit.
// The zero-row test and all four transitions must commute with projection.
export function reduction(scan = guarded) {
  const next = (seen, match) =>
    !scan(bool, !seen, [{ visible: true, match, error: false }]).rest;
  const seed = Number(!scan(bool, true, []).rest);
  const ops = ["and", "or"].filter((name) =>
    [false, true].every((seen) =>
      [false, true].every(
        (match) => bool[name](seen, match) === next(seen, match)
      )
    )
  );
  if (ops.length !== 1 || seed !== 0) {
    throw new TypeError("No exact fold");
  }
  return { seed, op: ops[0] };
}
