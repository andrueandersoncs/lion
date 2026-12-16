// GF.LANGUAGES. Work directly with private executions. These games have two
// public commands and two possible answers. A dead world has no success on
// any finite program. A total world has only successes on every such program.
import invariant from "node:assert/strict";

const send = [0, -1, -1];
const game = (states, answers, commands) => ({
  states,
  initial: [0, 1],
  answers,
  commands,
});
function fixtures() {
  const stationary = [
    [0, 0, 0],
    [1, 0, 1],
  ];
  const mixed = game(
    3,
    [[0, 1], []],
    [
      [
        [0, 0, 0],
        [0, 1, 2],
      ],
      stationary,
    ]
  );
  // Both can start command 0. A different reply always reaches the dead
  // world, so neither can guarantee success with that command.
  const dead = game(
    3,
    [[0, 1], []],
    [
      [
        [0, 0, 0],
        [0, 1, 2],
        [1, 0, 2],
        [1, 1, 1],
      ],
      stationary,
    ]
  );
  // Dual obstruction. At least one reply always reaches a total world.
  const total = game(
    3,
    [[0, 1, 2], [2]],
    [
      [
        [0, 0, 0],
        [0, 1, 2],
        [1, 0, 2],
        [1, 1, 1],
        [2, 0, 2],
      ],
      [...stationary, [2, 0, 2]],
    ]
  );
  const order = game(
    2,
    [[0, 1], []],
    [
      [
        [0, 0, 0],
        [0, 1, 0],
        [1, 1, 0],
        [1, 0, 0],
      ],
      [
        [0, 0, 0],
        [0, 0, 0],
        [1, 0, 0],
      ],
    ]
  );
  // A read reveals the private bit. The two possible returns are equally
  // available at either start, but the continuation can depend on the reply.
  const read = game(
    2,
    [[0, 1], []],
    [
      [
        [0, 0, 0],
        [1, 1, 1],
      ],
      stationary,
    ]
  );
  const moves = [
    [
      [0, 0, 0],
      [1, 0, 2],
      [2, 0, 2],
    ],
    [...stationary, [2, 0, 2]],
  ];
  const old = game(3, [[0, 1, 2], []], moves);
  const changed = game(
    3,
    [
      [0, 1, 2],
      [0, 1],
    ],
    moves
  );
  const signs = game(2, [[0], [0]], [[[0, 0, 0]], [[0, 1, 0]]]);
  const blocked = game(2, [[0], [0]], [[], []]);
  const choose = [0, -1, -2];
  return [
    ["same guarantees", mixed, 1, 2, true, send],
    ["different possibilities", mixed, 9, 10, false, send],
    ["possibility on a larger belief", mixed, 10, 11, false, send],
    ["dead successor", dead, 1, 2, true, choose],
    ["dead successor distinguishes possibility", dead, 9, 10, false, choose],
    ["total successor", total, 9, 10, true, choose],
    ["total successor distinguishes guarantee", total, 1, 2, false, choose],
    ["ordered guarantees", order, 1, 2, true, send],
    ["ordered possibilities", order, 5, 6, true, [1, -1, -1]],
    ["immediate answers", read, 1, 2, false, choose],
    ["original question", old, 1, 2, true, [0, -2, -2]],
    ["original possibilities", old, 9, 10, true, [0, -2, -2]],
    ["new question", changed, 1, 2, false, [0, -2, -2]],
    ["new possibilities", changed, 9, 10, false, [0, -2, -2]],
    ["opposite signs", signs, 1, 6, true, send],
    ["blocked reverses the comparison", blocked, 1, 6, false, send],
    ["unreachable beliefs", blocked, 0, 4, true, send],
  ].map(([name, g, left, right, equal, tree]) => ({
    name,
    game: g,
    left,
    right,
    equal,
    tree,
  }));
}

export function examples() {
  return fixtures().map(({ tree: _, ...row }) => row);
}

// Keep duplicate successful paths, failures and absent commands in order.
// Omit all private state IDs, including the starting ID, from the transcript.
export function run(g, code, tree) {
  const paths = [];
  function visit(s, t, replies) {
    if (typeof t === "number") {
      paths.push([replies, -1 - t, g.answers[-1 - t].includes(s)]);
      return;
    }
    const edges = g.commands[t[0]].filter(([from]) => s === from);
    if (!edges.length) {
      paths.push([replies, null, false]);
    }
    for (const [, r, to] of edges) {
      visit(to, t[r + 1], [...replies, r]);
    }
  }
  const size = 2 ** g.states;
  for (let s = 0; s < g.states; s++) {
    if ((code % size) & (1 << s)) {
      visit(s, tree, []);
    }
  }
  const must = paths.every((p) => p[2]),
    may = paths.some((p) => p[2]);
  return { must, may, accept: code < size ? must : !may, paths };
}

// Independent induction certificates for all equal pairs. The three cases
// for a private start are no successes (0), mixed (1), only successes (2).
// Check closure of a proposed invariant even on unrealizable vectors.
function certificate({ name, game: g, left, right }) {
  const states = Array.from({ length: g.states }, (_, i) => i);
  const accepts = (code, x) =>
    states.every(
      (i) => !(code & (1 << i)) || x[i] === (code >= 2 ** g.states ? 0 : 2)
    );
  const holds = (x) => {
    if (name === "opposite signs") {
      return x[0] === 2 && x[1] === 0;
    }
    if (name === "original question" || name === "original possibilities") {
      return x.every((v) => v === x[0]);
    }
    if (name === "same guarantees" || name === "dead successor") {
      return x[2] === 0 && accepts(left, x) === accepts(right, x);
    }
    if (name === "total successor") {
      return x[2] === 2 && accepts(left, x) === accepts(right, x);
    }
    return accepts(left, x) === accepts(right, x);
  };
  const vectors = Array.from({ length: 3 ** g.states }, (_, i) =>
    states.map((k) => Math.floor(i / 3 ** k) % 3)
  ).filter(holds);
  invariant.ok(vectors.length);
  for (const x of vectors) {
    invariant.equal(accepts(left, x), accepts(right, x));
  }
  for (const answer of g.answers) {
    invariant.ok(holds(states.map((s) => (answer.includes(s) ? 2 : 0))));
  }
  let products = 0;
  for (const edges of g.commands) {
    for (const x of vectors) {
      for (const y of vectors) {
        const result = states.map((s) => {
          const outcomes = edges
            .filter(([from]) => s === from)
            .map(([, r, to]) => (r ? y : x)[to]);
          if (!outcomes.some(Boolean)) {
            return 0;
          }
          return outcomes.every((v) => v === 2) ? 2 : 1;
        });
        invariant.ok(holds(result), name);
        products++;
      }
    }
  }
  return { vectors: vectors.length, products };
}

// Finite bind replaces a return by the continuation for that public answer.
export const bind = (tree, next) =>
  typeof tree === "number"
    ? next[-1 - tree]
    : [tree[0], bind(tree[1], next), bind(tree[2], next)];

export function controls() {
  const rows = fixtures().map((row) => {
    const { name, game: g, left, right, equal, tree } = row;
    const pair = (t) => [run(g, left, t), run(g, right, t)];
    const [a, b] = pair(tree);
    invariant.equal(a.accept === b.accept, equal, name);
    for (const leaf of [-1, -2]) {
      const [x, y] = pair(leaf);
      invariant.equal(x.accept, y.accept, name);
    }
    return { name, tree, a, b, certificate: equal ? certificate(row) : null };
  });
  const changed = fixtures().find((row) => row.name === "new question").game;
  const stay = [1, -1, -1],
    next = [-2, -1];
  const compare = (t) => [run(changed, 1, t).must, run(changed, 2, t).must];
  const before = [compare(send), compare(stay)];
  const after = [compare(bind(send, next)), compare(bind(stay, next))];
  invariant.deepEqual(before, [
    [true, true],
    [true, true],
  ]);
  invariant.deepEqual(after, [
    [true, false],
    [true, true],
  ]);
  return { rows, composition: { send, stay, next, before, after } };
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
