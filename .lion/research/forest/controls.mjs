import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { check, inspect } from "./census.mjs";
import { changes, project } from "./changes.mjs";
import { accepts } from "./check.mjs";
import { forest, replay } from "./language.mjs";
import { atDepth } from "./oracle.mjs";
import permission from "./permission.json";
import slack from "./slack.json";

// Only branch b has enough time to repeat a belief.
export function delays() {
  const { depth, trees } = check(slack);
  invariant.equal(depth, 2);
  const all = forest(slack);
  const easy = forest({ ...slack, initial: [2] });
  const local = trees.filter(([, es]) =>
    easy.certificate.rows[0][2].includes(es[1][1][0])
  );
  invariant.equal(local.length, 1);
  invariant.equal(trees.length, 2);
  invariant.equal(easy.depth, 0);
  invariant.ok(
    trees.every(
      (t) => Math.max(...replay(slack, t).map(([, h]) => h.length)) === depth
    )
  );
  const wrong = structuredClone(trees[1]);
  wrong[1][1][1][1][0][1] = structuredClone(trees[1][1][1][1]);
  invariant.ok(!accepts(slack, all.certificate, wrong));
  const paths = replay(slack, wrong);
  invariant.ok(paths.every(([, , s, a]) => slack.answers[a].includes(s)));
  invariant.equal(Math.max(...paths.map(([, h]) => h.length)), 3);
  const extra = atDepth(slack, 3);
  inspect(slack, all.bounded(3), extra);
  invariant.equal(extra.length, 3);
  return { depth, trees, local: local.length, later: extra.length };
}

export function two(r = 0, t = 1) {
  return {
    states: 2,
    initial: [0],
    answers: [[1], [1]],
    commands: [
      [
        [0, r, 1],
        [0, t, 1],
        [0, r, 1],
      ],
    ],
  };
}

export function labels() {
  const game = two(7, 4);
  const { trees } = check(game);
  const merged = check(two(7, 7));
  invariant.equal(merged.trees.length, 2);
  invariant.equal(trees.length, 4);
  const choose = forest(game);
  const t = choose.at(1n);
  invariant.deepEqual(t, [
    0,
    [
      [7, [-1, []]],
      [4, [-2, []]],
    ],
  ]);
  const paths = replay(game, t);
  invariant.deepEqual(paths, [
    [0, [7], 1, 0],
    [0, [4], 1, 1],
    [0, [7], 1, 0],
  ]);
  invariant.throws(() => choose.at(4n), RangeError);
  invariant.throws(() => choose.at(-1n), RangeError);
  const [a, b] = t[1];
  const cert = choose.certificate;
  const wrong = [
    null,
    [],
    [0],
    [0, {}, []],
    [0, [a, a]],
    [0, [a, b, a]],
    [0, [b, a]],
    [0, [a]],
    [0, []],
    [-1, []],
    [0, [a, [4, [-3, []]]]],
    [0, [a, [4, [-2, [a]]]]],
    [0, [a, [4, [-2, []], null]]],
    [-0, [a, b]],
  ];
  for (const tree of wrong) {
    invariant.equal(accepts(game, cert, tree), false);
  }
  const damaged = structuredClone(cert);
  damaged.rows[0][2].length = 0;
  invariant.equal(accepts(game, damaged, t), false);
  invariant.equal(
    accepts({ ...game, commands: [game.commands[0].slice(0, 2)] }, cert, t),
    false
  );
  return {
    independent: trees.length,
    merged: merged.trees.length,
    paths,
    attacks: wrong.length + 2,
  };
}

export function partial() {
  const game = {
    states: 3,
    initial: [0, 1],
    answers: [[2]],
    commands: [[[0, 8, 2]]],
  };
  const f = forest(game),
    t = [0, [[8, [-1, []]]]];
  invariant.equal(check(game).depth, null);
  invariant.equal(accepts(game, f.certificate, t), false);
  const paths = replay(game, t);
  invariant.deepEqual(paths, [
    [0, [8], 2, 0],
    [1, [], 1, null],
  ]);
  invariant.equal(f.count, 0n);
  invariant.throws(() => f.at(0n), RangeError);
  return paths;
}

export function edits() {
  const decisions = [];
  for (let mask = 0; mask < 8; mask++) {
    const selected = [1, 2, 3].filter((k) => mask & (1 << (k - 1)));
    const game = project(permission, selected);
    const { depth, trees } = check(game);
    const expected = mask & 1 && mask & 6 ? 2 : null;
    invariant.equal(depth, expected);
    decisions.push([selected, depth, trees.length]);
  }
  const { least, choices } = changes(permission);
  invariant.equal(least, 2n);
  invariant.deepEqual(
    choices.map((x) => x.edits),
    [
      [1, 3],
      [1, 2],
    ]
  );
  const seen = choices.map(({ answer: a, game }) => {
    invariant.equal(a.count, 1n);
    const t = a.at(0n);
    invariant.equal(accepts(game, a.certificate, t), true);
    invariant.equal(
      accepts(project(permission, [2, 3]), a.certificate, t),
      false
    );
    return replay(game, t);
  });
  invariant.deepEqual(seen[0], seen[1]);
  const both = project(permission, [1, 2, 3]);
  const every = replay(both, choices[0].answer.at(0n));
  invariant.deepEqual(
    every,
    seen[0].flatMap((row) => [row, row])
  );
  const shared = changes({
    ...permission,
    commands: permission.commands.map((c) =>
      c
        .map(([s, r, t, ...xs]) => [s, r, t, ...xs.filter((x) => x !== 1)])
        .filter((x) => x[3] !== -1)
    ),
  });
  invariant.equal(shared.least, 1n);
  invariant.equal(shared.choices.length, 2);
  return {
    decisions,
    price: Number(least),
    edits: choices.map((x) => x.edits),
    once: Number(shared.least),
    public: seen[0],
    duplicate: every.length,
  };
}

export function deep(d) {
  const rows = Array.from({ length: d }, (_, i) => [
    [i, 1, i + 1],
    [i, 0, i + 1],
  ]).flat();
  const game = {
    states: d + 1,
    answers: [[d], [d]],
    initial: [0],
    commands: [rows],
  };
  const f = forest(game);
  invariant.equal(f.depth, d);
  invariant.equal(f.count, 1n << (1n << BigInt(d)));
  invariant.equal(f.nodes, d + 1);
  const left = f.at(0n),
    right = f.at(f.count - 1n);
  invariant.ok(!same(left, right));
  invariant.ok(
    accepts(game, f.certificate, left) && accepts(game, f.certificate, right)
  );
  return {
    depth: d,
    nodes: f.nodes,
    programs: String(f.count),
    leaves: replay(game, left).length,
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify([delays(), labels(), partial(), edits(), deep(8)])
  );
}
