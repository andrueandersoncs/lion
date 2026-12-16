// The fixtures fix the public inputs, prices and allowed choices by hand.
// Neither a successful enumeration nor a generated certificate is the judge.
import invariant from "node:assert/strict";
import { accepts } from "../forest/check.mjs";
import { replay } from "../forest/language.mjs";
import slack from "../forest/slack.json";
import { valid } from "../strategy/check.mjs";
import { build, independent, rulesOf, shared, validated } from "./language.mjs";

const readers = [{ valid, accepts, outcomes: replay }, shared, validated];
const end = (i = 0) => [-1 - i, []];
const submit = (api, g, c, t) => [api.valid(g, c), api.accepts(g, c, t)];
function expect(game, cert, tree, accepted = true, correct = true) {
  for (const api of readers) {
    invariant.deepEqual(submit(api, game, cert, tree), [correct, accepted]);
  }
}
function traces(game, tree, wanted) {
  for (const api of readers) {
    invariant.deepEqual(api.outcomes(game, tree), wanted);
  }
  return wanted;
}

// The second command still reaches state 2. The fault can therefore
// preserve every state and even every cost while omitting one obligation.
export function challenge(dormant, first = 7, second = 4) {
  const game = {
    states: 3,
    initial: [0],
    answers: dormant ? [[1], [0]] : [[1]],
    commands: [
      [
        [0, first, 1],
        [0, second, 2],
      ],
      [[0, second, 2]],
    ],
  };
  const erase = (compile) => (g) => {
    const altered = structuredClone(g);
    altered.commands[0].pop();
    return compile(altered);
  };
  const rows = (root) => ({
    basis: game,
    rows: [root, [[1], 0, [-1]], [[2], null, []]],
  });
  const real = rows(dormant ? [[0], 0, [-2]] : [[0], null, []]);
  const fake = rows(dormant ? [[0], 0, [-2]] : [[0], 1, [0]]);
  const offered = dormant ? end(1) : [0, [[first, end()]]];
  const faulty = build(erase(rulesOf));
  const correlated = build(erase(rulesOf), erase(independent));
  for (const api of [shared, validated]) {
    invariant.deepEqual(api.forest(game).certificate, real);
  }
  expect(game, real, offered, dormant);
  expect(game, fake, offered, dormant, dormant);
  invariant.notDeepEqual(faulty.inspect(game), validated.inspect(game));
  for (const api of [faulty, correlated]) {
    const bad = api.forest(game);
    invariant.deepEqual(bad.certificate, fake);
    invariant.equal(bad.count, 1n);
    invariant.deepEqual(bad.at(0n), offered);
    invariant.deepEqual(submit(api, game, fake, offered), [true, true]);
  }
  let disagreements = 0;
  for (const api of [
    build(erase(rulesOf), independent),
    build(rulesOf, erase(independent)),
  ]) {
    invariant.throws(() => api.inspect(game), /Inconsistent alternatives/);
    invariant.throws(() => api.forest(game), /Inconsistent alternatives/);
    invariant.deepEqual(submit(api, game, fake, offered), [false, false]);
    disagreements++;
  }
  const paths = traces(
    game,
    offered,
    dormant
      ? [[0, [], 0, 1]]
      : [
          [0, [first], 1, 0],
          [0, [second], 2, null],
        ]
  );
  return {
    game,
    correct: real.rows,
    altered: fake.rows,
    offered,
    paths,
    disagreements,
    correctReader: submit(shared, game, fake, offered),
    commonReader: submit(faulty, game, fake, offered),
    correlatedReader: submit(correlated, game, fake, offered),
  };
}

export function ordered(first = 7, second = 4) {
  const game = {
    states: 2,
    initial: [0],
    answers: [[1], [1]],
    commands: [
      [
        [0, first, 1],
        [0, second, 1],
        [0, first, 1],
      ],
    ],
  };
  const root = [[0], 1, [0]],
    leaf = [[1], 0, [-1, -2]];
  const claim = (rows) => ({ basis: game, rows });
  const cert = claim([root, leaf]);
  const a = [first, end()],
    b = [second, end(1)];
  const tree = [0, [a, b]];
  expect(game, cert, tree);
  // The *right* certificate still fits a defective rule that lost the second
  // label. Only the submitted plan now exposes the omitted obligation.
  const erase = (g) => {
    const atoms = rulesOf(g);
    atoms[0].rules[0][1].pop();
    return atoms;
  };
  const broken = build(erase);
  const shorter = [0, [a]];
  invariant.deepEqual(submit(broken, game, cert, shorter), [true, true]);
  invariant.deepEqual(submit(build(erase, independent), game, cert, shorter), [
    false,
    false,
  ]);
  invariant.equal(broken.forest(game).count, 2n);
  invariant.equal(shared.forest(game).count, 4n);
  const omitted = traces(game, shorter, [
    [0, [first], 1, 0],
    [0, [second], 1, null],
    [0, [first], 1, 0],
  ]);
  const paths = traces(game, tree, [
    [0, [first], 1, 0],
    [0, [second], 1, 1],
    [0, [first], 1, 0],
  ]);
  const proposals = [
    null,
    [],
    [0],
    [0, {}],
    [0, []],
    shorter,
    [0, [b, a]],
    [0, [a, a]],
    [0, [a, b, a]],
    [0, [a, [second, end(2)]]],
    [0, [a, [second, end(), null]]],
    [0, [a, [second, [-1, [b]]]]],
    [0, [a, [second, [-1, [], 0]]]],
    [-0, [a, b]],
    [-1, []],
  ];
  for (const bad of proposals) {
    expect(game, cert, bad, false);
  }
  const claims = [
    null,
    {},
    { ...cert, extra: true },
    claim([]),
    claim([leaf, root]),
    claim([root]),
    claim([root, leaf, leaf]),
    claim([[[0], 0, [0]], leaf]),
    claim([[[0], null, []], leaf]),
    claim([root, [[1], 0, [-1]]]),
    claim([root, [[1], 0, [-2, -1]]]),
    claim([root, [[1], 0, [-1, -1]]]),
    claim([root, [[0], 0, [-1, -2]]]),
  ];
  for (const bad of claims) {
    expect(game, bad, tree, false, false);
  }
  const stale = { ...game, commands: [game.commands[0].slice(0, 2)] };
  // Same grouped command, costs and legal proposal, different path count.
  expect(stale, cert, tree, false, false);
  expect(game, { ...cert, basis: stale }, tree, false, false);
  expect(stale, { ...cert, basis: stale }, tree);
  traces(stale, tree, paths.slice(0, 2));
  return {
    paths,
    omitted,
    proposals: proposals.length,
    claims: claims.length,
    stale: 2,
  };
}

export function delays() {
  const rows = [
    [[0], 2, [0]],
    [[1], 1, [1]],
    [[2], 0, [-1]],
    [[3], 0, [-1]],
  ];
  const cert = { basis: slack, rows };
  const wait = (next) => [1, [[0, next]]];
  const root = (easy) => [
    0,
    [
      [0, wait(end())],
      [1, easy],
    ],
  ];
  let easy = end();
  const horizons = [];
  for (let k = 0; k <= 2; k++) {
    const tree = root(easy);
    expect(slack, cert, tree, k <= 1);
    const paths = traces(slack, tree, [
      [0, [0, 0], 3, 0],
      [0, [1, ...new Array(k).fill(0)], 2, 0],
    ]);
    horizons.push(paths.map(([, h]) => h.length));
    easy = wait(easy);
  }
  const late = { basis: slack, rows: [[[0], 3, [0]], ...rows.slice(1)] };
  expect(slack, late, root(wait(wait(end()))), false, false);
  return { horizons, legal: 2, late: 1 };
}

function partial() {
  const game = {
    states: 3,
    initial: [0, 1],
    answers: [[2]],
    commands: [[[0, 8, 2]]],
  };
  const cert = { basis: game, rows: [[[0, 1], null, []]] };
  const tree = [0, [[8, end()]]];
  expect(game, cert, tree, false);
  return traces(game, tree, [
    [0, [8], 2, 0],
    [1, [], 1, null],
  ]);
}

export function hidden(label = 8) {
  const game = {
    states: 2,
    initial: [0, 1],
    answers: [[0], [1]],
    commands: [
      [
        [0, label, 0],
        [1, label, 1],
      ],
    ],
  };
  const cert = { basis: game, rows: [[[0, 1], null, []]] };
  const tree = [0, [[label, end()]]];
  expect(game, cert, tree, false);
  invariant.deepEqual(validated.inspect(game), [
    { states: [0, 1], rules: [[0, [[label, 0]]]] },
  ]);
  return traces(game, tree, [
    [0, [label], 0, 0],
    [1, [label], 1, 0],
  ]);
}

export function adversary() {
  const faults = challenge(false),
    dormant = challenge(true),
    order = ordered(),
    delay = delays(),
    blocked = partial();
  invariant.deepEqual(dormant.correct, dormant.altered);
  return {
    omission: faults.correctReader.every((x) => !x),
    common: faults.commonReader.every(Boolean),
    independent: faults.disagreements === 2 && dormant.disagreements === 2,
    cases: delay.legal === 2 && blocked[1][3] === null,
    forms: order.proposals > 0 && order.claims > 0 && order.stale === 2,
    replay: order.paths.length === 3 && faults.paths[1][3] === null,
    faults,
    dormant,
    ordered: order,
    slack: delay,
    partial: blocked,
    hidden: hidden(),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(adversary()));
}
