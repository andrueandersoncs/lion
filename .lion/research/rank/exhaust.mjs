import invariant from "node:assert/strict";
import { check } from "./check.mjs";
import { solve } from "./rank.mjs";

// Exact 2-atom oracle. Four coordinates. Proposal P includes 0 so that
// the verifier also sees every inadmissible zero-cost assertion.
// Omitting witness descent gives precisely the bare equations.
export function naive(program, rows) {
  const top = program.length + 1;
  const get = (x) => (x < 0 ? rows[-1 - x][1] : rows[x][0]);
  return program.every((rules, i) => {
    const yes = Math.min(
      top,
      ...rules.map((c) => 1 + Math.max(0, ...c.map(get)))
    );
    const no = Math.max(
      0,
      ...rules.map((c) => Math.min(top, ...c.map((x) => get(-1 - x))))
    );
    return yes === rows[i][0] && no === rows[i][1];
  });
}
export function exhaustive(programs) {
  const summaries = {
    assignments: 0,
    accepted: 0,
    naive: 0,
    artificial: 0,
    alternate: 0,
    bad: 0,
    zero: 0,
    orders: 0,
  };
  let first;
  for (const p of programs) {
    invariant.equal(p.length, 2);
    const cert = solve(p);
    const want = cert.map((row) => row.slice(0, 2));
    let valid = 0;
    for (let word = 0; word < 256; word++) {
      const table = [
        [word & 3, (word >> 2) & 3, 0],
        [(word >> 4) & 3, (word >> 6) & 3, 0],
      ];
      const eq = naive(p, table);
      summaries.assignments++;
      summaries.naive += Number(eq);
      summaries.zero += Number(!(table[0][0] && table[1][0]));
      let choices = 0;
      // Equal heights or either strict ordering cover every possible
      // integer pair. Equality of values alone does not enforce support.
      for (const [a, b] of [
        [0, 0],
        [0, 1],
        [1, 0],
      ]) {
        table[0][2] = a;
        table[1][2] = b;
        choices += Number(check(p, table));
        summaries.orders++;
      }
      if (choices) {
        summaries.alternate += Number(choices > 1);
        summaries.accepted++;
        valid++;
        invariant.ok(eq);
        invariant.deepEqual(
          table.map((r) => r.slice(0, 2)),
          want
        );
      } else if (eq) {
        summaries.artificial++;
        if (!first) {
          first = { program: p, want, other: structuredClone(table) };
        }
      }
    }
    summaries.bad += Number(valid !== 1);
  }
  const loop = [[[0]]],
    falseUnknown = [[2, 2, 0]];
  invariant.ok(naive(loop, falseUnknown) && !check(loop, falseUnknown));
  invariant.deepEqual(solve(loop), [[2, 0, 0]]);
  invariant.deepEqual(solve([[[-1]]])[0].slice(0, 2), [2, 2]);
  return { summaries, first };
}
