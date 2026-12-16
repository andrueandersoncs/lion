import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { direct, games } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const failure = { depth: null, best: [] };

// Independent closed form for the binary census only. Any ambiguous reply
// leaves both states possible, hence gives no progress at the first move.
// A separated 1 either already accepts, or it must admit a command whose
// entire row reaches 0. In the latter case no deeper plan can help:
// an adversary can keep the only nonaccepting state forever.
function binary(commands, both) {
  const sends = (table, s) => table.some(([from]) => from === s);
  const reset = commands.some(
    (table) =>
      sends(table, 1) && table.every(([from, , to]) => from !== 1 || to === 0)
  );
  const one = [],
    two = [];
  for (const [i, table] of commands.entries()) {
    if (!(sends(table, 0) && sends(table, 1))) {
      continue;
    }
    if (
      table.some(([, r, t]) => table.some(([, s, u]) => r === s && t !== u))
    ) {
      continue;
    }
    if (both || table.every(([, , to]) => to === 0)) {
      one.push(i);
    } else if (reset) {
      two.push(i);
    }
  }
  if (one.length) {
    return { depth: 1, best: one };
  }
  return two.length ? { depth: 2, best: two } : failure;
}

beforeAll(() => {
  let count = 0;
  for (const game of games()) {
    let mask = 0;
    for (const [k, table] of game.commands.entries()) {
      for (const [from, reply, to] of table) {
        mask += 2 ** (8 * k + 4 * from + 2 * reply + to);
      }
    }
    invariant.equal(mask, Math.floor(count / 2));
    const both = Boolean(count % 2);
    invariant.deepEqual(game.answers, both ? [[0], [1]] : [[0]]);
    invariant.deepEqual(direct(game), binary(game.commands, both));
    count++;
  }
  invariant.equal(count, 131_072);
}, 60_000);

it.prop(
  "renaming replies and duplicating or permuting hidden transitions preserves every optimal first command",
  {
    mask: int(0, 65_535),
    both: Schema.Boolean,
    offset: int(1, 250),
  },
  ({ mask, both, offset }) => {
    const commands = [0, 1].map((k) =>
      [0, 1].flatMap((s) =>
        [0, 1].flatMap((r) =>
          [0, 1].flatMap((t) =>
            mask & (1 << (8 * k + 4 * s + 2 * r + t))
              ? [[s, r + offset, t]]
              : []
          )
        )
      )
    );
    const expected = binary(commands, both);
    const noisy = commands.map((table) => [...table.toReversed(), ...table]);
    expect(
      direct({
        states: 2,
        initial: [0, 1],
        answers: both ? [[0], [1]] : [[0]],
        commands: noisy,
      })
    ).toEqual(expected);
  },
  options
);

it.prop(
  "the longest compulsory branch determines the optimum and merging public replies destroys progress",
  {
    n: int(1, 16),
    blocked: Schema.Boolean,
    alias: Schema.Boolean,
  },
  ({ n, blocked, alias }) => {
    const last = n + 3;
    const read = [
      [0, 0, 2],
      [1, alias ? 0 : 1, 3],
    ];
    const game = {
      states: last + 1,
      initial: [0, 1],
      answers: [[last]],
      commands: [
        [[0, 0, last]], // blocked in state 1
        read,
        [
          [0, 0, 0],
          [1, 0, 1],
          [0, 1, last],
          [1, 1, last],
        ], // may wait forever
        read.toReversed(),
        ...Array.from({ length: last - 2 }, (_, i) => [[2 + i, 0, 3 + i]]),
      ],
    };
    if (blocked) {
      game.commands.pop();
    }
    expect(direct(game)).toEqual(
      alias || blocked ? failure : { depth: last - 1, best: [1, 3] }
    );
  },
  options
);

it.prop(
  "all common returns are tied, and an empty initial set earns none",
  {
    flags: Schema.Tuple(Array.from({ length: 6 }, () => Schema.Boolean)),
    empty: Schema.Boolean,
  },
  ({ flags, empty }) => {
    const answers = flags.map((ok, i) => (ok ? [0, 1] : [i % 2]));
    const best = flags.flatMap((ok, i) => (ok ? [~i] : []));
    const game = {
      states: 2,
      initial: empty ? [] : [0, 1],
      answers,
      commands: [
        [
          [0, 0, 0],
          [1, 0, 1],
        ],
      ],
    };
    expect(direct(game)).toEqual(
      empty || !best.length ? failure : { depth: 0, best }
    );
  },
  options
);

it.prop(
  "out-of-domain transitions, sparse data or malformed replies cannot disappear during evaluation",
  { n: int(1, 32), k: int(1, 8) },
  ({ n, k }) => {
    const g = { states: n, initial: [0], answers: [[0]], commands: [[]] };
    for (const commands of [
      [[[0, -k, 0]]],
      [[[n, 0, 0]]],
      [[[0, 0, n]]],
      [[[0, 1]]],
      [new Array(k)],
    ]) {
      expect(() => direct({ ...g, commands })).toThrow();
    }
    expect(() => direct({ ...g, initial: new Array(k) })).toThrow();
  },
  options
);
