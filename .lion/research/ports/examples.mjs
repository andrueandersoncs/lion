import invariant from "node:assert/strict";
import { ports } from "./ports.mjs";

const read = [
  [0, 0, 2],
  [1, 1, 3],
];
const reverse = [
  [0, 1, 3],
  [1, 0, 2],
];
const commands = [
  read,
  reverse,
  [...read, ...read],
  [],
  [
    [0, 0, 3],
    [1, 1, 2],
  ],
];
const game = { states: 4, initial: [0, 1], answers: [[2], [3]], commands };
// The read can only be performed once. The caller has to finish the
// computation after this point, using only the returned value.
export function examples() {
  const p = ports(game);
  const initial = p.machine.ids[3],
    negative = p.machine.ids[19];
  const row = (t, i = initial) => p.compile(t, 2)[i];
  const distinct = [0, -1, -2],
    same = [0, -1, -1];
  const expose = row(distinct),
    forget = row(same),
    reverseLabels = row([0, -2, -1]);
  const s = p.finish(expose),
    diff = p.distinguish(expose, reverseLabels);
  invariant.deepEqual(s, [-1, -2]);
  invariant.equal(forget, null);
  invariant.equal(p.finish(forget), null);
  invariant.equal(p.accepts(forget, s), false);
  invariant.equal(p.accepts(expose, diff), !p.accepts(reverseLabels, diff));
  // Filling occurrences independently was possible. Replacing two
  // visible ports by the same subsequent port destroys that possibility.
  const independent = p.call[0][initial];
  invariant.ok(independent.every((x) => p.live[x]));
  const collapse = p.bind(
    p.compile(distinct, 2),
    [p.compile(-1, 1), p.compile(-1, 1)],
    1
  );
  invariant.deepEqual(collapse, p.compile(same, 1));
  invariant.equal(collapse[initial], null);
  const blocked = [3, -1, -2];
  invariant.equal(row(blocked), null);
  invariant.deepEqual(row(blocked, negative), [
    p.machine.ids[0],
    p.machine.ids[0],
  ]);
  invariant.ok(p.accepts(row(blocked, negative), s));
  // Losing all completions and having no possible success are distinct.
  // An ordinary return can succeed in one possible world. A suffix
  // that blocks in both worlds achieves absence of success instead.
  const prevent = p.finish(row(same, negative));
  invariant.ok(prevent && Array.isArray(prevent[0]));
  invariant.equal(p.accepts(row(same, negative), s), false);
  invariant.equal(p.accepts(row(same, negative), prevent), true);
  const traces = commands.slice(0, 3).map((edges) => edges.map((e) => e[1]));
  invariant.equal(new Set(traces.map((x) => x.join())).size, 3);
  for (const i of [1, 2]) {
    invariant.equal(p.distinguish(expose, row([i, -1, -2])), null);
    invariant.deepEqual(row([i, -1, -2], negative), row(distinct, negative));
  }
  const broad = ports({
    ...game,
    answers: [
      [2, 3],
      [2, 3],
    ],
  });
  invariant.deepEqual(
    broad.compile(distinct, 2),
    broad.compile([4, -1, -2], 2)
  );
  invariant.notDeepEqual(p.compile(distinct, 2), p.compile([4, -1, -2], 2));
  // Three replies, one never reached, and a command with no possible reply.
  const other = ports({ ...game, commands: [read, []] }, [[1, 2, 0], []]);
  const at = other.machine.ids[3];
  invariant.deepEqual(other.finish(other.compile([0, -2, -2, -1], 2)[at]), s);
  invariant.equal(other.compile([1], 0)[at], null);
  invariant.deepEqual(other.compile([1], 0)[other.machine.ids[19]], []);
  invariant.throws(() => other.compile([0, -2, -1], 2));
  invariant.throws(() => other.compile([0, -2, -3, -1], 2));
  invariant.throws(() => p.accepts(expose, [-1]));
  invariant.throws(() => ports({ ...game, answers: [] }));
  return {
    expose,
    forget,
    s,
    diff,
    prevent,
    traces,
    collapse: collapse[initial],
    blocked: row(blocked, negative),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(examples()));
}
