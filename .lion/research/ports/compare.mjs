import invariant from "node:assert/strict";
import { closed } from "../languages/induction.mjs";
import { oracle } from "../languages/oracle.mjs";
import { games } from "../strategy/oracle.mjs";
import { closure, verdict } from "./oracle.mjs";
import { ports } from "./ports.mjs";

const size = (x) => Math.ceil(Math.log2(x));
const key = (row) => (row === null ? 0 : 1 + 8 * row[0] + row[1]);
const starts = [1, 2, 5, 6];
function exercise(p, vectors, rows, counts) {
  const { finish, accepts, distinguish, representatives } = p;
  const test = (row, trees) =>
    row?.every((x, k) => p.machine.check(representatives[x], trees[k])) ??
    false;
  // Different rows of constraints must have a real distinguishing caller.
  const seen = [];
  for (const x of rows.values()) {
    const one = finish(x);
    invariant.equal(one !== null, x !== null);
    if (one !== null) {
      invariant.ok(test(x, one) && accepts(x, one));
      counts.witnesses++;
    }
    for (const y of seen) {
      const ts = distinguish(x, y);
      invariant.ok(ts && test(x, ts) !== test(y, ts));
      counts.separators++;
    }
    seen.push(x);
  }
  // No distinct questions may be indistinguishable on definable suffixes.
  const labels = representatives.map((x) =>
    vectors.map((v) => Number(v.results[x])).join("")
  );
  invariant.equal(new Set(labels).size, labels.length);
}
export function check(game, raw, p, vectors, counts) {
  const { machine, bind, compile, call, representatives } = p;
  const { ids } = machine;
  invariant.ok(closed(game, machine, vectors));
  const { codes, trees } = raw;
  const indices = new Map(),
    profiles = [],
    rows = new Map(),
    classes = new Set(),
    now = new Set();
  // Factor each row across the first and second complete continuation.
  // Also compute the eight verdicts independently from the raw outcome set.
  const length = vectors.length;
  const left = new Uint8Array(length),
    right = new Uint8Array(length);
  const V = vectors.map((x) => x.results);
  const immediate = game.answers.length === 2;
  for (const code of codes) {
    const t = trees[code];
    const out =
      t < 0
        ? compile(t, 2)
        : bind(
            call[t[0]],
            [profiles[indices.get(t[1])], profiles[indices.get(t[2])]],
            2
          );
    profiles[code] = out;
    indices.set(t, code);
    left.fill(0);
    right.fill(0);
    let tag = 0;
    for (const i of starts) {
      tag = 65 * tag + key(out[ids[i]]);
    }
    classes.add(tag);
    for (let i = 0; i < 8; i++) {
      const row = out[ids[i]];
      rows.set(key(row), row);
      if (row === null) {
        continue;
      }
      const a = representatives[row[0]],
        b = representatives[row[1]];
      for (let j = 0; j < length; j++) {
        left[j] |= V[j][a] << i;
        right[j] |= V[j][b] << i;
      }
    }
    if (immediate) {
      now.add(verdict(code, V[0], V[1]));
    }
    for (let a = 0; a < length; a++) {
      for (let b = 0; b < length; b++) {
        if ((left[a] & right[b]) !== verdict(code, V[a], V[b])) {
          throw new Error("Wrong interface");
        }
      }
    }
  }
  exercise(p, vectors, rows, counts);
  counts.games++;
  counts.effects += codes.length;
  counts.profiles += classes.size;
  counts.simpler += Number(classes.size < codes.length);
  if (immediate) {
    counts.now += now.size;
    counts.later += classes.size;
    counts.coarse += Number(now.size < classes.size);
  }
  counts.products += codes.length ** 2 * game.commands.length;
  counts.trials += codes.length * length ** 2;
  counts.rawBits += 10;
  counts.tableBits += 4 * length ** 2;
  // One reference per nonempty pair or an empty-product marker. Each
  // singleton only needs tags for its own mode. The full table is common.
  let bits = 0;
  for (const side of [0, 4]) {
    const tags = new Set(ids.slice(side, side + 4).filter((i) => p.live[i]))
      .size;
    bits += 2 * size(1 + tags * tags);
  }
  counts.portBits += bits;
  counts.more += Number(bits > 10);
  counts.less += Number(bits < 10);
  counts.indexBits += size(classes.size);
}
export function census(suite = games()) {
  const counts = {
    games: 0,
    effects: 0,
    profiles: 0,
    simpler: 0,
    now: 0,
    later: 0,
    coarse: 0,
    products: 0,
    trials: 0,
    witnesses: 0,
    separators: 0,
    rawBits: 0,
    tableBits: 0,
    portBits: 0,
    more: 0,
    less: 0,
    indexBits: 0,
  };
  for (const game of suite) {
    check(game, closure(game), ports(game), oracle(game), counts);
  }
  return counts;
}
if (import.meta.main) {
  console.log(JSON.stringify(census()));
}
