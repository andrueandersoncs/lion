// Model the original conditional plan exactly. The command must revoke the
// reported source. Keep the required old value in the postcondition.
// In the free variant the actor may choose either revocation after a read.

import { valid } from "./check.mjs";
import { plan } from "./solve.mjs";

const names = ["A", "B"];
export function grantGame(worlds, free = false) {
  const start = worlds.map((_, i) => i);
  const [read, revokeA, revokeB] = [[], [], []];
  const n = worlds.length;
  const ends = [3 * n, 3 * n + 1];
  for (const [i, w] of worlds.entries()) {
    const actual = names.indexOf(w.source);
    for (const label of w.reports) {
      const report = names.indexOf(label);
      read.push([i, report, n + 2 * i + report]);
    }
    for (const reply of [0, 1]) {
      if (w.allow && (free || reply === actual)) {
        [revokeA, revokeB][actual].push([n + 2 * i + reply, 0, ends[actual]]);
      }
    }
  }
  return {
    states: 3 * n + 2,
    initial: start,
    answers: ends.map((e) => [e]),
    commands: [read, revokeA, revokeB],
  };
}
export function decide(game) {
  if (!game.initial.length) {
    return { depth: null, best: [] };
  }
  const certificate = plan(game);
  if (!valid(game, certificate)) {
    throw new Error("Bad decision table");
  }
  const [, depth, best] = certificate.rows[0];
  return { depth, best };
}
export function analyze(worlds) {
  const game = grantGame(worlds),
    [read, ...revoke] = game.commands;
  // The guarantee drops duplicate replies. The separate public history
  // projection must retain both their order and their multiplicity.
  const leaves = game.initial.flatMap((i) => {
    const received = read.filter(([from]) => from === i);
    if (!received.length) {
      return [{ blocked: true }];
    }
    return received.map(([, r, to]) =>
      revoke[r].some(([s]) => s === to)
        ? { blocked: false, world: null, answer: names[r] }
        : { blocked: true }
    );
  });
  const together = decide(game);
  return {
    each: worlds.length > 0 && worlds.every((w) => names.includes(w.source)),
    common: worlds.length
      ? names.filter((k) => worlds.every((w) => k === w.source))
      : [],
    after: worlds.map((w) => (w.source === "A" ? null : w.source)),
    leaves,
    may: leaves.some((l) => !l.blocked),
    must: together.depth !== null,
  };
}
