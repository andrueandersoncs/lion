import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { atDepth, enumerate } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const end = (i) => [-1 - i, []];

// Independent binary calculation. Any reply with both destinations at
// the root gives back all initial uncertainty; such an action can never
// be shortest. At 1 without an answer, the adversary can stay forever
// unless some enabled action sends every outgoing transition to 0.
function binary(commands, both) {
  const outgoing = (k, s) => commands[k].filter(([from]) => from === s);
  const resets = [0, 1].map((s) =>
    [0, 1].flatMap((k) => {
      const row = outgoing(k, s);
      if (!(row.length && row.every(([, , to]) => to === 0))) {
        return [];
      }
      const labels = [...new Set(row.map(([, r]) => r))];
      return [[k, labels.map((r) => [r, end(0)])]];
    })
  );
  const quick = [],
    long = [];
  for (const [k, table] of commands.entries()) {
    if (!(outgoing(k, 0).length && outgoing(k, 1).length)) {
      continue;
    }
    const rows = [0, 1].flatMap((r) => {
      const edge = table.find(([, reply]) => reply === r);
      return edge ? [[r, edge[2]]] : [];
    });
    if (table.some(([, r, t]) => rows.some(([a, b]) => a === r && b !== t))) {
      continue;
    }
    // The census visits each source in order, so label 1 can precede 0.
    if (table[0][1] === 1) {
      rows.reverse();
    }
    if (both || rows.every(([, t]) => t === 0)) {
      quick.push([k, rows.map(([r, t]) => [r, end(t)])]);
      continue;
    }
    const choices = ([r, t]) =>
      [...(t === 0 ? [end(0)] : []), ...resets[t]].map((sub) => [r, sub]);
    for (const x of choices(rows[0])) {
      if (rows.length === 1) {
        long.push([k, [x]]);
      } else {
        for (const y of choices(rows[1])) {
          long.push([k, [x, y]]);
        }
      }
    }
  }
  if (quick.length) {
    return { depth: 1, trees: quick };
  }
  return { depth: long.length ? 2 : null, trees: long };
}

beforeAll(() => {
  for (let mask = 0; mask < 65_536; mask++) {
    const commands = [0, 1].map((k) =>
      [0, 1].flatMap((f) =>
        [0, 1].flatMap((r) =>
          [0, 1].flatMap((t) =>
            mask & (1 << (8 * k + 4 * f + 2 * r + t)) ? [[f, r, t]] : []
          )
        )
      )
    );
    for (const both of [false, true]) {
      const game = {
        states: 2,
        initial: [0, 1],
        answers: both ? [[0], [1]] : [[0]],
        commands,
      };
      invariant.deepEqual(
        enumerate(game),
        binary(commands, both),
        `mask ${mask} both=${both}`
      );
    }
  }
}, 60_000);

it.prop(
  "live replies in edge order have independent continuations, repeated labels do not",
  {
    n: int(1, 5),
    label: int(1, 500),
    same: Schema.Boolean,
    copies: int(1, 4),
  },
  ({ n, label, same, copies }) => {
    const hi = label + 1,
      lo = same ? hi : label;
    const repeated = Array.from({ length: copies }, () => [1, hi, 2]);
    const game = {
      states: 3,
      initial: [0, 1],
      answers: Array.from({ length: n }, () => [2]),
      commands: [
        [[2, lo, 0], ...repeated, [0, lo, 2], ...repeated],
        [[1, hi, 2]],
      ],
    };
    const trees = [];
    for (let i = 0; i < n; i++) {
      if (same) {
        trees.push([0, [[hi, end(i)]]]);
      } else {
        for (let j = 0; j < n; j++) {
          trees.push([
            0,
            [
              [hi, end(i)],
              [lo, end(j)],
            ],
          ]);
        }
      }
    }
    expect(enumerate(game)).toEqual({ depth: 1, trees });
    expect(atDepth(game, 0)).toEqual([]);
  },
  options
);

it.prop(
  "a short branch may delay at a solved state for all slack allowed by its sibling",
  {
    n: int(1, 6),
    label: int(1, 100),
    merged: Schema.Boolean,
  },
  ({ n, label, merged }) => {
    const start = 2 + n;
    const chain = Array.from({ length: n }, (_, i) => [[3 + i, 0, 2 + i]]);
    const game = {
      states: start + 1,
      initial: [0, 1],
      answers: [[2]],
      commands: [
        [
          [1, label, 2],
          [0, merged ? label : 0, start],
        ],
        [[2, 1, 2]],
        ...chain,
      ],
    };
    let long = end(0),
      short = end(0);
    for (let i = 0; i < n; i++) {
      long = [2 + i, [[0, long]]];
    }
    const trees = [];
    for (let i = 0; i <= n; i++) {
      trees.push([
        0,
        [
          [label, short],
          [0, long],
        ],
      ]);
      short = [1, [[1, short]]];
    }
    expect(atDepth(game, n)).toEqual([]);
    expect(enumerate(game)).toEqual(
      merged ? { depth: null, trees: [] } : { depth: n + 1, trees }
    );
  },
  options
);

it.prop(
  "bounded answers precede commands, and commands cannot use secret intermediate states",
  {
    budget: int(0, 3),
    reply: int(0, 200),
    answers: int(1, 3),
  },
  ({ budget, reply, answers }) => {
    const game = {
      states: 2,
      initial: [0, 1],
      answers: [
        ...[0, 1].map((s) => [s]),
        ...Array.from({ length: answers }, () => [0, 1]),
      ],
      commands: [
        [
          [0, reply, 0],
          [1, reply, 1],
        ],
        [
          [1, reply, 1],
          [0, reply, 0],
        ],
        [[0, reply, 0]],
      ],
    };
    const immediate = Array.from({ length: answers }, (_, i) => end(i + 2));
    let trees = immediate;
    for (let d = 0; d < budget; d++) {
      trees = [
        ...immediate,
        ...[0, 1].flatMap((k) => trees.map((t) => [k, [[reply, t]]])),
      ];
    }
    expect(enumerate(game)).toEqual({ depth: 0, trees: immediate });
    expect(atDepth(game, budget)).toEqual(trees);
  },
  options
);

it.prop(
  "malformed supports, unreachable invalid transitions and invalid budgets fail before search",
  {
    i: int(1, 10),
  },
  ({ i }) => {
    const base = { states: 2, initial: [0], answers: [[0]], commands: [] };
    for (const bad of [
      { initial: [] },
      { initial: [1, 0] },
      { initial: [0, 0] },
      { answers: [new Array(i)] },
      { commands: [[[1, -i, 0]]] },
      { commands: [[[1, 0, i + 1]]] },
      { commands: [new Array(i)] },
    ]) {
      expect(() => enumerate({ ...base, ...bad })).toThrow();
    }
    expect(() => atDepth(base, -i)).toThrow();
  },
  options
);
