// An open tree has one hole for each possible public result, no matter
// how often it occurs. A row is either impossible (null), or one question
// per hole. The caller supplies one complete program per hole.
import { solve } from "../languages/language.mjs";

const list = (length, f) => Array.from({ length }, (_, i) => f(i));
export function ports(game, alphabet) {
  const machine = solve(game, alphabet);
  const { ids, table, depth, check, separate } = machine;
  const top = ids[0];
  if (depth[0] === null) {
    throw new RangeError("Need at least one closed tree");
  }
  const representatives = table.map((_, i) => ids.indexOf(i));
  const live = representatives.map((i) => depth[i] !== null);
  const half = ids.length / 2;
  // Intersection is only needed for questions that have a common sign.
  // Use representatives of that sign to combine them. A shared class may
  // have representatives on both sides, with the same intersection.
  const choices = table.map(() => [-1, -1]);
  for (const [i, id] of ids.entries()) {
    choices[id][Number(i >= half)] = i;
  }
  function meet(a, b) {
    if (a === b || b === top) {
      return a;
    }
    if (a === top) {
      return b;
    }
    for (const side of [0, 1]) {
      const x = choices[a][side],
        y = choices[b][side];
      if (x >= 0 && y >= 0) {
        return ids[x | y];
      }
    }
    throw new Error("No common observation");
  }
  const witness = [];
  function tree(id) {
    if (witness[id] !== undefined) {
      return witness[id];
    }
    const row = table[id],
      r = row.returns.indexOf(true),
      d = depth[representatives[id]];
    if (d === null) {
      throw new Error("Empty language");
    }
    if (r >= 0) {
      return -1 - r;
    }
    const c = row.calls.findIndex((xs) =>
      xs?.every((x) => depth[representatives[x]] < d)
    );
    if (c < 0) {
      throw new Error("Missing productive command");
    }
    witness[id] = Object.freeze([c, ...row.calls[c].map(tree)]);
    return witness[id];
  }
  const finish = (row) => (row === null ? null : row.map(tree));
  function distinguish(x, y) {
    if (x === null || y === null) {
      return finish(x ?? y);
    }
    const i = x.findIndex((s, j) => s !== y[j]);
    if (i < 0) {
      return null;
    }
    const a = representatives[x[i]],
      b = representatives[y[i]];
    const t = separate(a, b);
    const result = finish(check(a, t) ? x : y);
    result[i] = t;
    return result;
  }
  // The composition law is also the interpreter for commands.
  function rowAfter(row, after, n) {
    if (row === null) {
      return null;
    }
    const out = new Array(n).fill(top);
    for (let i = 0; i < row.length; i++) {
      const later = after[i][row[i]];
      if (later === null) {
        return null;
      }
      for (let j = 0; j < n; j++) {
        const q = meet(out[j], later[j]);
        if (!live[q]) {
          return null;
        }
        out[j] = q;
      }
    }
    return out;
  }
  const call = table[0].calls.map((_, i) => table.map((row) => row.calls[i]));
  const bind = (prefix, after, n) =>
    prefix.map((row) => rowAfter(row, after, n));
  function unit(i, n) {
    if (!Number.isSafeInteger(i) || i < 0 || i >= n) {
      throw new TypeError("Unknown port");
    }
    return live.map((ok, q) =>
      ok ? list(n, (j) => (i === j ? q : top)) : null
    );
  }
  function compile(t, n) {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new TypeError("Bad port count");
    }
    if (Number.isSafeInteger(t) && t < 0) {
      return unit(-1 - t, n);
    }
    if (
      !(
        Array.isArray(t) &&
        Number.isSafeInteger(t[0]) &&
        t[0] >= 0 &&
        machine.alphabet[t[0]]?.length === t.length - 1
      )
    ) {
      throw new TypeError("Invalid command");
    }
    return bind(
      call[t[0]],
      Array.from(t.slice(1), (x) => compile(x, n)),
      n
    );
  }
  function accepts(row, trees) {
    if (row === null) {
      return false;
    }
    if (!Array.isArray(trees) || trees.length !== row.length) {
      throw new TypeError("Missing continuation");
    }
    // Validate every subtree, even at an unreachable port. The table
    // checker alone is a decision procedure for well-formed trees.
    for (const t of trees) {
      machine.result(t, []);
    }
    return row.every((q, i) => check(representatives[q], trees[i]));
  }
  return {
    machine,
    call,
    bind,
    compile,
    finish,
    distinguish,
    accepts,
    representatives,
    meet,
    live,
  };
}
if (import.meta.main) {
  const [game, n, t, i, other] = process.argv
    .slice(2)
    .map((x) => JSON.parse(x));
  const { compile, finish, distinguish, machine } = ports(game);
  const index = machine.ids[i];
  const first = compile(t, n)[index],
    answer = finish(first);
  const diff =
    other === undefined
      ? undefined
      : distinguish(first, compile(other, n)[index]);
  console.log(JSON.stringify({ first, answer, diff }));
}
