// Return answer a as -1-a, or send [command, ...continuations].
// The finite alphabet gives the order of branches, including unreachable
// replies. The two tests on a belief are must and absence of any success.
import { validate } from "../strategy/game.mjs";

export const mask = (xs) => xs.reduce((b, i) => b | (1 << i), 0);
const active = (x, i) => (x & (1 << i)) !== 0;
const binary = (game) => game.commands.map(() => [0, 1]);
export function questions(game, alphabet = binary(game)) {
  validate(game);
  // Two complete powersets must fit a single JavaScript array.
  if (2 ** (game.states + 1) > 0xff_ff_ff_ff) {
    throw new RangeError("State table too large");
  }
  if (
    !Array.isArray(alphabet) ||
    alphabet.length !== game.commands.length ||
    !game.commands.every((edges, k) => {
      const letters = alphabet[k];
      return (
        Array.isArray(letters) &&
        Array.from(letters).every(
          (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0)
        ) &&
        new Set(letters).size === letters.length &&
        edges.every(([, r]) => letters.includes(r))
      );
    })
  ) {
    throw new TypeError("Invalid reply alphabet");
  }
  const size = 2 ** game.states,
    nodes = [];
  const answers = game.answers.map(mask);
  for (const side of [0, size]) {
    for (let belief = 0; belief < size; belief++) {
      const returns = answers.map((a) => (belief & (side ? a : ~a)) === 0);
      const calls = game.commands.map((edges, k) => {
        let missing = belief;
        const to = alphabet[k].map(() => side);
        for (const [s, r, t] of edges) {
          if (active(belief, s)) {
            missing &= ~(1 << s);
            to[alphabet[k].indexOf(r)] |= 1 << t;
          }
        }
        return !side && missing ? null : to;
      });
      nodes.push({ returns, calls });
    }
  }
  return nodes;
}

// A null rule has no derivation. Closing the nonempty products computes
// a witness of least depth and a complete list of productive rules.
function close(nodes) {
  const witnesses = nodes.map((x) => {
    const i = x.returns.indexOf(true);
    return i < 0 ? null : -1 - i;
  });
  const depth = witnesses.map((x) => (x === null ? null : 0));
  for (let d = 1; ; d++) {
    let changed = false;
    for (const [i, row] of nodes.entries()) {
      if (depth[i] !== null) {
        continue;
      }
      const c = row.calls.findIndex((pair) =>
        pair?.every((x) => depth[x] !== null && depth[x] < d)
      );
      if (c >= 0) {
        depth[i] = d;
        witnesses[i] = [c, ...row.calls[c].map((x) => witnesses[x])];
        changed = true;
      }
    }
    if (!changed) {
      break;
    }
  }
  const normal = nodes.map(({ returns, calls }) => ({
    returns,
    calls: calls.map((p) => (p?.every((x) => depth[x] !== null) ? p : null)),
  }));
  return { normal, witnesses, depth };
}

function classes(keys) {
  const ids = new Map();
  return keys.map((x) => {
    if (!ids.has(x)) {
      ids.set(x, ids.size);
    }
    return ids.get(x);
  });
}

export function refine(nodes) {
  const history = [
    classes(nodes.map((row) => row.returns.map(Number).join(""))),
  ];
  for (;;) {
    const prev = history.at(-1);
    const next = classes(
      nodes.map((row, i) =>
        [
          prev[i],
          ...row.calls.map((p) => (p ? p.map((s) => prev[s]).join(",") : "-")),
        ].join("|")
      )
    );
    if (next.every((x, i) => x === prev[i])) {
      return history;
    }
    history.push(next);
  }
}

export function accepts(nodes, id, tree) {
  if (Number.isSafeInteger(tree) && tree < 0) {
    return nodes[id].returns[-1 - tree] === true;
  }
  if (!(Array.isArray(tree) && Number.isSafeInteger(tree[0])) || tree[0] < 0) {
    return false;
  }
  const call = nodes[id].calls[tree[0]];
  return (
    !!call &&
    tree.length === call.length + 1 &&
    call.every((s, i) => accepts(nodes, s, tree[i + 1]))
  );
}

export function solve(game, alphabet = binary(game)) {
  const nodes = questions(game, alphabet);
  const { normal, witnesses, depth } = close(nodes);
  const history = refine(normal),
    ids = history.at(-1);
  const table = [];
  for (const [i, row] of normal.entries()) {
    if (table.length === ids[i]) {
      table.push({
        returns: row.returns,
        calls: row.calls.map((p) => (p ? p.map((j) => ids[j]) : null)),
      });
    }
  }
  const check = (i, t) => accepts(table, ids[i], t);
  // A distinguishing child can be placed in a successful context exactly
  // because all remaining siblings of this command have a witness.
  function separate(x, y) {
    const k = history.findIndex((h) => h[x] !== h[y]);
    if (k < 0) {
      return null;
    }
    const a = normal[x],
      b = normal[y];
    if (k === 0) {
      return -1 - a.returns.findIndex((v, i) => v !== b.returns[i]);
    }
    const prior = history[k - 1];
    for (let i = 0; i < a.calls.length; i++) {
      const p = a.calls[i],
        q = b.calls[i];
      if (!p !== !q) {
        return [i, ...(p ?? q).map((j) => witnesses[j])];
      }
      if (!p) {
        continue;
      }
      const r = p.findIndex((v, j) => prior[v] !== prior[q[j]]);
      if (r >= 0) {
        const child = separate(p[r], q[r]);
        const side = check(p[r], child) ? p : q;
        return [i, ...side.map((s, j) => (j === r ? child : witnesses[s]))];
      }
    }
    throw new Error("Invalid partition history");
  }
  const { states } = game;
  const size = 2 ** states,
    initial = game.initial.slice(),
    answers = game.answers.length;
  const arities = alphabet.map((xs) => xs.length);
  function legal(t) {
    if (Number.isSafeInteger(t)) {
      return t < 0 && -t <= answers;
    }
    return (
      Array.isArray(t) &&
      Number.isSafeInteger(t[0]) &&
      t[0] >= 0 &&
      t[0] < arities.length &&
      t.length === arities[t[0]] + 1 &&
      Array.from(t.slice(1)).every(legal)
    );
  }
  function result(tree, belief = initial) {
    if (
      !(
        legal(tree) &&
        Array.isArray(belief) &&
        Array.from(belief).every(
          (i) => Number.isSafeInteger(i) && i >= 0 && i < states
        )
      )
    ) {
      throw new TypeError("Invalid program or belief");
    }
    const x = mask(belief);
    return { must: check(x, tree), may: !check(x + size, tree) };
  }
  return {
    nodes,
    depth,
    history,
    ids,
    table,
    separate,
    result,
    check,
    alphabet: alphabet.map((xs) => xs.slice()),
  };
}
if (import.meta.main) {
  const game = JSON.parse(process.argv[2]);
  const { ids, table, result } = solve(game);
  const answer = process.argv[3]
    ? result(JSON.parse(process.argv[3]))
    : undefined;
  console.log(JSON.stringify({ ids, table, answer }));
}
