// One ordered language of public replies for synthesis and validation.
import { isDeepStrictEqual as equal } from "node:util";
import { check, solve } from "../balance/balance.mjs";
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

// A second interpretation uses a list of obligations and direct selection
// from the public relation. It consumes no intermediate producer results.
export function independent(game) {
  validate(game);
  const todo = [game.initial],
    all = [];
  function index(next) {
    const s = [...new Set(next)].sort((a, b) => a - b);
    const i = todo.findIndex((x) => equal(x, s));
    return i < 0 ? todo.push(s) - 1 : i;
  }
  for (const states of todo) {
    const rules = [];
    for (const [i, xs] of game.answers.entries()) {
      if (!states.some((x) => !xs.includes(x))) {
        rules.push([-1 - i, []]);
      }
    }
    for (const [move, edges] of game.commands.entries()) {
      if (states.every((x) => edges.some(([s]) => x === s))) {
        const live = edges.filter(([s]) => states.includes(s));
        const labels = new Set(live.map(([, r]) => r));
        rules.push([
          move,
          Array.from(labels, (r) => [
            r,
            index(live.filter((e) => e[1] === r).map((e) => e[2])),
          ]),
        ]);
      }
    }
    all.push({ states, rules });
  }
  return all;
}

export function recover(rows, n) {
  const b = n + 1;
  return rows.map(([, d]) => (d === null ? [b, 0] : [d + 1, b * b - (d + 1)]));
}

function interpret(atoms, claim) {
  const clauses = atoms.map(({ rules }) =>
    rules.map(([, ps]) => ps.map(([, i]) => i))
  );
  const evidence =
    claim === undefined ? solve(clauses) : recover(claim.rows, atoms.length);
  if (!check(clauses, evidence)) {
    throw new TypeError("Incorrect costs");
  }
  const ranks = evidence.map(([p]) => (p <= atoms.length ? p - 1 : null));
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

  function member(i, d, p) {
    return (
      Array.isArray(p) &&
      p.length === 2 &&
      Array.isArray(p[1]) &&
      allowed(i, d).some(
        ([m, ps]) =>
          Object.is(m, p[0]) &&
          ps.length === p[1].length &&
          ps.every(([r, j], k) => {
            const pair = p[1][k];
            return (
              Array.isArray(pair) &&
              pair.length === 2 &&
              Object.is(r, pair[0]) &&
              member(j, d - 1, pair[1])
            );
          })
      )
    );
  }
  return { rows, evidence, bounded, member };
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

export function build(primary, secondary) {
  function inspect(game) {
    const atoms = primary(game);
    if (secondary && !equal(atoms, secondary(game))) {
      throw new TypeError("Inconsistent alternatives");
    }
    return atoms;
  }
  function forest(game) {
    const { rows, evidence, bounded } = interpret(inspect(game));
    const depth = rows[0][1];
    return {
      depth,
      ...bounded(depth),
      bounded,
      evidence,
      certificate: structuredClone({ basis: game, rows }),
    };
  }
  function test(game, claim, tree, need) {
    try {
      if (!claim) {
        return false;
      }
      const { rows, member } = interpret(inspect(game), claim);
      const d = rows[0][1];
      return (
        equal(claim, { basis: game, rows }) &&
        (!need || (d !== null && member(0, d, tree)))
      );
    } catch {
      return false;
    }
  }
  return {
    inspect,
    forest,
    outcomes,
    valid: (game, claim) => test(game, claim, null, false),
    accepts: (game, claim, tree) => test(game, claim, tree, true),
  };
}

// Execute on the original ordered occurrences, including failed attempts.
// A missing commanded reply or a missing continuation is an explicit stop.
function outcomes(game, tree) {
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

export const shared = build(rulesOf);
export const validated = build(rulesOf, independent);
