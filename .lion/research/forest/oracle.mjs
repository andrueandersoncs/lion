// GF.FOREST. Direct public-history enumeration. No policy cache or shared
// choice at equal endpoints. Intended only for games whose output fits.
const id = (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
const list = (xs, test) => Array.isArray(xs) && Array.from(xs).every(test);
function validate(game) {
  const { states, initial, answers, commands } = game;
  const state = (i) => id(i) && i < states;
  const support = (xs) =>
    list(xs, (s, i) => state(s) && (i === 0 || xs[i - 1] < s));
  const edge = (e) =>
    Array.isArray(e) &&
    e.length === 3 &&
    state(e[0]) &&
    id(e[1]) &&
    state(e[2]);
  if (
    Object.keys(game).length !== 4 ||
    !["states", "initial", "answers", "commands"].every((k) =>
      Object.hasOwn(game, k)
    ) ||
    !id(states) ||
    !support(initial) ||
    initial.length === 0 ||
    !list(answers, support) ||
    !list(commands, (c) => list(c, edge))
  ) {
    throw new TypeError("Expected a finite game with nonempty initial support");
  }
}

// Replay only the chosen public events from the beginning. Each endpoint
// represents one possible hidden run. Repeated edges may repeat endpoints.
function replay(game, history) {
  let ends = game.initial;
  for (const [move, label] of history) {
    const next = [];
    for (const s of ends) {
      for (const [from, reply, to] of game.commands[move]) {
        if (s === from && reply === label) {
          next.push(to);
        }
      }
    }
    ends = next;
  }
  return ends;
}
const common = (states, support) => states.every((s) => support.includes(s));

// Filter in original edge order before taking the first occurrence of
// each label. A command blocked at even one live endpoint is unavailable.
function* extensions(game, ends) {
  for (const [move, edges] of game.commands.entries()) {
    if (!ends.every((s) => edges.some(([from]) => s === from))) {
      continue;
    }
    const labels = new Set();
    for (const [from, label] of edges) {
      if (ends.includes(from)) {
        labels.add(label);
      }
    }
    yield [move, [...labels]];
  }
}

// This first pass only establishes the horizon. On a successful path
// returning to exactly the same possible states, the later subtree can
// replace the earlier one. This preserves success and never increases
// height. Repetition-free paths are finite. null means horizon exhausted
// before resolving this path, false means no simple completion remains.
function possible(game, history, prior, left) {
  const ends = replay(game, history);
  if (game.answers.some((a) => common(ends, a))) {
    return true;
  }
  if (prior.some((old) => common(ends, old) && common(old, ends))) {
    return false;
  }
  if (left === 0) {
    return null;
  }
  let undecided = false;
  for (const [move, labels] of extensions(game, ends)) {
    let result = true;
    for (const label of labels) {
      const child = possible(
        game,
        [...history, [move, label]],
        [...prior, ends],
        left - 1
      );
      if (child === false) {
        result = false;
        break;
      }
      if (child === null) {
        result = null;
      }
    }
    if (result === true) {
      return true;
    }
    if (result === null) {
      undecided = true;
    }
  }
  return undecided ? null : false;
}

// A partial policy is a preorder sequence of moves with their public
// replies. The pending list contains all the public histories still to
// label. Expand the leftmost first, even if an answer is already legal.
function expand(game, budget) {
  const trees = [];
  const path = [];
  function complete() {
    let next = 0;
    function build() {
      const [move, labels] = path[next++];
      return [move, labels.map((label) => [label, build()])];
    }
    trees.push(build());
  }
  function visit(frontier) {
    if (!frontier.length) {
      complete();
      return;
    }
    const [history, ...later] = frontier;
    const ends = replay(game, history);
    for (const [i, support] of game.answers.entries()) {
      if (common(ends, support)) {
        path.push([-i - 1, []]);
        visit(later);
        path.pop();
      }
    }
    if (history.length === budget) {
      return;
    }
    for (const [move, labels] of extensions(game, ends)) {
      const children = labels.map((label) => [...history, [move, label]]);
      path.push([move, labels]);
      visit([...children, ...later]);
      path.pop();
    }
  }
  visit([[]]);
  return trees;
}

export function atDepth(game, budget) {
  validate(game);
  if (!id(budget)) {
    throw new RangeError("Invalid policy budget");
  }
  return expand(game, budget);
}
export function enumerate(game) {
  validate(game);
  for (let depth = 0; ; depth++) {
    const ready = possible(game, [], [], depth);
    if (ready === false) {
      return { depth: null, trees: [] };
    }
    if (ready === true) {
      return { depth, trees: expand(game, depth) };
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(enumerate(JSON.parse(process.argv[2]))));
}
