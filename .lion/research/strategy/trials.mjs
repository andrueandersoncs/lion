import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { valid } from "./check.mjs";
import { direct, games } from "./oracle.mjs";
import { plan, search } from "./solve.mjs";

const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
const from = (cert) => ({ depth: cert.rows[0][1], best: cert.rows[0][2] });
export function exhaustive() {
  const digest = createHash("sha256"),
    counts = [{}, {}],
    labels = new Set();
  let tested = 0,
    failures = 0,
    illegal = 0,
    trace = 0,
    rows = 0,
    gameBytes = 0,
    compiled = 0,
    tied = 0,
    beats = 0;
  const disagreements = [];
  for (const game of games()) {
    const { certificate: c, evidence } = search(game);
    const { basis, ...proof } = evidence;
    const actual = from(c),
      expected = direct(game);
    const ok = valid(game, JSON.parse(JSON.stringify(c)));
    illegal += Number(!ok);
    if (!(same(actual, expected) && ok) && failures++ < 3) {
      disagreements.push({ game, actual, expected, ok });
    }
    const data = counts[game.answers.length - 1];
    data[expected.depth] = (data[expected.depth] ?? 0) + 1;
    tied += Number(expected.best.length > 1);
    const a = bytes(proof),
      b = bytes(c.rows);
    trace += a;
    rows += b;
    gameBytes += bytes(game);
    compiled += bytes(basis);
    beats += Number(b < a);
    const key = JSON.stringify(game);
    labels.add(key);
    digest.update(key).update(JSON.stringify([actual, expected, ok]));
    tested++;
  }
  invariant.equal(tested, 131_072);
  invariant.equal(labels.size, tested);
  return {
    tested,
    illegal,
    failures,
    disagreements,
    counts,
    tied,
    trace,
    rows,
    gameBytes,
    compiled,
    beats,
    digest: digest.digest("hex"),
  };
}
export function controls() {
  const split = [
    [0, 0, 0],
    [1, 1, 1],
  ];
  const merged = [
    [0, 0, 0],
    [1, 0, 1],
  ];
  const base = {
    states: 2,
    initial: [0, 1],
    answers: [[0], [1]],
    commands: [split, split, merged, split.slice(0, 1)],
  };
  const cert = plan(base);
  invariant.deepEqual(from(cert), { depth: 1, best: [0, 1] });
  invariant.ok(valid(base, cert));
  const hidden = { ...base, commands: [merged, split.slice(0, 1)] };
  const no = plan(hidden);
  invariant.deepEqual(from(no), { depth: null, best: [] });
  invariant.ok(valid(hidden, no));
  const attacks = [];
  function reject(name, g, result) {
    invariant.equal(valid(g, result), false, name);
    attacks.push(name);
  }
  const damage = (name, edit) => {
    const bad = structuredClone(cert);
    edit(bad);
    reject(name, base, bad);
  };
  damage("empty", (x) => (x.rows.length = 0));
  damage("omitted tie", (x) => x.rows[0][2].pop());
  damage("bad order", (x) => x.rows[0][2].reverse());
  damage("unavailable", (x) => (x.rows[0][2] = [3]));
  damage("stall", (x) => (x.rows[0][2] = [2]));
  damage("premature", (x) => (x.rows[0] = [[0, 1], 0, [-1]]));
  damage("too large", (x) => (x.rows[0][1] = 2));
  damage("deny", (x) => (x.rows[0] = [[0, 1], null, []]));
  damage("hidden", (x) => (x.rows[0][0] = [0]));
  damage("drop reply", (x) => x.rows.pop());
  damage("cycle", (x) => (x.rows[1] = [[0], 1, [0, 1, 2, 3]]));
  damage("wrong target", (x) => (x.rows[2][2] = [-1]));
  damage("extra", (x) => x.rows.push(x.rows[0]));
  damage("duplicate", (x) => (x.rows[2] = x.rows[1]));
  damage("supplied verdict", (x) => (x.valid = true));
  damage("changed evidence", (x) => (x.basis.initial = [0]));
  reject("stale", hidden, cert);
  reject("relabeled", hidden, { ...cert, basis: hidden });
  reject("false success", hidden, { ...no, rows: [[[0, 1], 1, [0]]] });
  const high = {
    states: 3,
    initial: [0, 1],
    answers: [[2]],
    commands: [
      [
        [0, 7, 2],
        [1, 9, 2],
      ],
      [
        [0, 7, 0],
        [1, 9, 1],
      ],
    ],
  };
  const longer = plan(high);
  invariant.ok(valid(high, longer));
  invariant.deepEqual(from(longer), { depth: 1, best: [0] });
  longer.rows[0] = [[0, 1], 2, [1]];
  reject("winning but slower", high, longer);
  return { attacks, cert, no };
}
if (import.meta.main) {
  console.log(JSON.stringify({ cases: exhaustive(), controls: controls() }));
}
