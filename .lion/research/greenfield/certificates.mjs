// Trusted, independent finite checkers. Inputs and claim are supplied by the caller.
// Recompute the obligations without using candidate code or its transition functions.
import { isDeepStrictEqual as equal } from "node:util";

export const grantClaim = "read, revoke reported grant, return original source";

export function verifyGrant(input, claim, certificate) {
  if (!(Array.isArray(input?.worlds) && certificate)) {
    return false;
  }
  if (
    !equal(input, certificate?.basis) ||
    claim !== grantClaim ||
    certificate.claim !== claim
  ) {
    return false;
  }
  const { worlds } = input;
  if (!worlds.length) {
    return false;
  }
  const expected = [];
  for (const w of worlds) {
    if (
      !["A", "B"].includes(w?.source) ||
      w.allow !== true ||
      !Array.isArray(w.reports) ||
      !w.reports.length
    ) {
      return false;
    }
    for (const report of w.reports) {
      if (report !== w.source) {
        return false;
      }
      expected.push({ blocked: false, world: null, answer: w.source });
    }
  }
  return equal(certificate.leaves, expected);
}

// A closed reachable graph containing the initial state implies safety.
// Build the reachable subset independently to also check the reported exact counts.
export function verifyLog(input, claim, certificate) {
  if (
    !Number.isSafeInteger(input?.depth) ||
    input.depth < 0 ||
    typeof input.fault !== "boolean" ||
    !equal(input, { depth: input.depth, fault: input.fault })
  ) {
    return false;
  }
  if (
    !equal(input, certificate?.basis) ||
    certificate.claim !== claim ||
    !["perEntry", "perPair"].includes(claim) ||
    !Array.isArray(certificate.states)
  ) {
    return false;
  }
  const project = (c) => (claim === "perEntry" ? c : Math.floor(c / 2));
  const seen = new Set();
  const queue = [{ c: 0, pending: 0 }];
  let edges = 0,
    stutters = 0;
  for (const { c, pending } of queue) {
    const key = `${c}/${pending}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (!certificate.states.some((s) => equal(s, { c, pending }))) {
      return false;
    }
    const next = [];
    if (pending + c < input.depth) {
      next.push({ c, pending: pending + 1 });
    }
    if (pending) {
      next.push({ c: c + 1, pending: pending - 1 });
    }
    if (input.fault && c < input.depth) {
      next.push({ c: c + 2, pending: 0 });
    }
    for (const t of next) {
      const delta = project(t.c) - project(c);
      if (delta !== 0 && delta !== 1) {
        return false;
      }
      edges++;
      stutters += Number(delta === 0);
      queue.push(t);
    }
  }
  return (
    seen.size === certificate.states.length &&
    equal(certificate.result, {
      verdict: "yes",
      states: seen.size,
      transitions: edges,
      stutters,
    })
  );
}
