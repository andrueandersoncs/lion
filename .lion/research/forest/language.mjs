// GF.FOREST. An answer is a zero-premise rule. A command has a
// premise for every *observed label*, in order of first occurrence.
// The premise's atom denotes all states compatible with that reply.
import { interpret } from "../signed/language.mjs";
import { validate } from "../strategy/game.mjs";

export function rulesOf(game) {
  validate(game);
  const ids = new Map(),
    atoms = [];
  function atom(states) {
    const key = states.join(",");
    if (!ids.has(key)) {
      ids.set(key, atoms.length);
      atoms.push({ states, rules: [] });
    }
    return ids.get(key);
  }
  atom(game.initial);
  for (const { states, rules } of atoms) {
    for (const [i, ys] of game.answers.entries()) {
      if (states.every((s) => ys.includes(s))) {
        rules.push([-1 - i, []]);
      }
    }
    for (const [i, edges] of game.commands.entries()) {
      const missing = new Set(states),
        groups = new Map();
      for (const [s, r, t] of edges) {
        if (!states.includes(s)) {
          continue;
        }
        missing.delete(s);
        if (!groups.has(r)) {
          groups.set(r, new Set());
        }
        groups.get(r).add(t);
      }
      if (!missing.size) {
        rules.push([
          i,
          Array.from(groups, ([r, xs]) => [
            r,
            atom(Array.from(xs).sort((a, b) => a - b)),
          ]),
        ]);
      }
    }
  }
  return atoms;
}

// The same ordinary positive clauses supply truth, reason and rank.
// Erasing the labels is safe for these projections only.
export function derive(atoms) {
  const rules = atoms.flatMap(({ rules: xs }, i) =>
    xs.map(([, ps]) => [i, ...ps.map(([, j]) => j)])
  );
  const value = interpret({ atoms: atoms.length, inputs: [], rules });
  const ranks = atoms.map((_, i) => {
    const why = value.why(0, i);
    return why.sign === 1 ? why.rank - 1 : null;
  });
  const admits = (i, remaining) => ranks[i] !== null && ranks[i] <= remaining;
  const allowed = (i, d) =>
    atoms[i].rules.filter(([, ps]) => ps.every(([, j]) => admits(j, d - 1)));
  const rows = atoms.map(({ states }, i) => [
    states,
    ranks[i],
    ranks[i] === null ? [] : allowed(i, ranks[i]).map(([m]) => m),
  ]);
  const memo = new Map();
  function expand(i, d) {
    const key = `${i}:${d}`;
    if (!memo.has(key)) {
      let count = 0n;
      const choices = allowed(i, d).map(([move, ps]) => {
        const children = ps.map(([r, j]) => [r, expand(j, d - 1)]);
        const ways = children.reduce((n, [, x]) => n * x.count, 1n);
        count += ways;
        return { move, children, ways };
      });
      memo.set(key, { choices, count });
    }
    return memo.get(key);
  }
  function bounded(d) {
    if (
      d !== null &&
      !(Number.isSafeInteger(d) && d >= 0 && !Object.is(d, -0))
    ) {
      throw new RangeError("Invalid depth");
    }
    const root = d !== null && admits(0, d) ? expand(0, d) : { count: 0n };
    return {
      count: root.count,
      at: (index) => decode(root, index),
      nodes: memo.size,
    };
  }
  return { rows, evidence: value.evidence, bounded };
}

// A shared family has independent occurrences. Mixed radix indexing
// expands just the requested proof. The rightmost child varies fastest.
function decode(root, input) {
  let index = input;
  if (typeof index === "bigint" && index >= 0n && index < root.count) {
    for (const { move, children, ways } of root.choices) {
      if (index < ways) {
        let stride = ways;
        return [
          move,
          children.map(([r, x]) => {
            stride /= x.count;
            return [r, decode(x, (index / stride) % x.count)];
          }),
        ];
      }
      index -= ways;
    }
  }
  throw new RangeError("Invalid proof index");
}
export function forest(game) {
  const { rows, evidence, bounded } = derive(rulesOf(game));
  const depth = rows[0][1];
  return {
    depth,
    ...bounded(depth),
    bounded,
    evidence,
    certificate: structuredClone({ basis: game, rows }),
  };
}

// Execute on the original ordered occurrences, including failed attempts.
// A missing commanded reply or a missing continuation is an explicit stop.
export function replay(game, tree) {
  validate(game);
  function visit(source, state, h, path) {
    if (path) {
      const [move, children] = path;
      if (move < 0) {
        return [[source, h, state, -1 - move]];
      }
      const edges = game.commands[move].filter(([s]) => s === state);
      if (edges.length) {
        return edges.flatMap(([, r, t]) =>
          visit(source, t, [...h, r], children.find(([k]) => k === r)?.[1])
        );
      }
    }
    return [[source, h, state, null]];
  }
  return game.initial.flatMap((s) => visit(s, s, [], tree));
}
