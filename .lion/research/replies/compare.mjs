import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { check, solve } from "../balance/balance.mjs";
import { current } from "../balance/prices.mjs";
import { accepts } from "../forest/check.mjs";
import { forest, replay as original } from "../forest/language.mjs";
import { enumerate } from "../forest/oracle.mjs";
import slack from "../forest/slack.json";
import { optimal, scalar } from "../signed/oracle.mjs";
import { valid } from "../strategy/check.mjs";
import { games } from "../strategy/oracle.mjs";
import { routes } from "./bundles.mjs";
import { recover } from "./language.mjs";
import { answer, replay } from "./signed.mjs";

export function census() {
  const hash = createHash("sha256");
  let tested = 0,
    trees = 0,
    rows = 0,
    rejected = 0,
    wins = 0,
    traces = 0;
  for (const game of games()) {
    const expected = enumerate(game);
    const ref = forest(game);
    invariant.ok(valid(game, ref.certificate));
    const cost = recover(ref.certificate.rows, ref.certificate.rows.length);
    const bad = structuredClone(ref.certificate);
    bad.rows[0][1] = expected.depth === null ? 0 : null;
    invariant.ok(!valid(game, bad));
    rows += cost.length;
    tested++;
    wins += Number(expected.depth !== null);
    for (const route of routes) {
      const out = route.forest(game);
      invariant.equal(out.depth, expected.depth);
      invariant.equal(out.count, BigInt(expected.trees.length));
      invariant.deepEqual(out.certificate, ref.certificate);
      invariant.deepEqual(out.evidence, cost);
      invariant.ok(route.valid(game, ref.certificate));
      invariant.ok(!route.valid(game, bad));
      rejected++;
      for (const [i, t] of expected.trees.entries()) {
        invariant.deepEqual(out.at(BigInt(i)), t);
        invariant.ok(route.accepts(game, ref.certificate, t));
        invariant.ok(
          !route.accepts(game, ref.certificate, [game.commands.length, t[1]])
        );
        invariant.deepEqual(route.outcomes(game, t), original(game, t));
      }
    }
    for (const t of expected.trees) {
      invariant.ok(accepts(game, ref.certificate, t));
      traces += original(game, t).length;
      trees++;
    }
    hash.update(JSON.stringify([game, expected]));
  }
  return {
    tested,
    trees,
    wins,
    rows,
    rejected,
    traces,
    digest: hash.digest("hex"),
  };
}

function indices(game, orders) {
  const expected = forest(game);
  for (const route of routes) {
    const x = route.forest(game);
    invariant.equal(x.count, expected.count);
    invariant.equal(x.nodes, expected.nodes);
    invariant.deepEqual(x.certificate, expected.certificate);
    invariant.throws(() => x.at(x.count), RangeError);
    for (const id of orders) {
      const t = x.at(id);
      invariant.deepEqual(t, expected.at(id));
      invariant.ok(route.accepts(game, expected.certificate, t));
      invariant.deepEqual(route.outcomes(game, t), original(game, t));
    }
  }
  return {
    depth: expected.depth,
    count: String(expected.count),
    memo: expected.nodes,
    checks: orders.length,
  };
}

export function index() {
  const large = {
    states: 9,
    initial: [0],
    answers: [[8], [8]],
    commands: [
      Array.from({ length: 8 }, (_, i) => [
        [i, 1, i + 1],
        [i, 0, i + 1],
      ]).flat(),
    ],
  };
  const full = 2n ** 256n;
  return {
    deep: indices(large, [0n, 1n, full / 2n, full - 1n]),
    delays: indices(slack, [0n, 1n]),
    none: indices(
      { states: 1, initial: [0], answers: [], commands: [[[0, 0, 0]]] },
      []
    ),
  };
}

export function requests() {
  const choices = [0, 1].flatMap((i) => [0, 1, -1, -2].map((j) => [i, j]));
  const ids = [0, 1, 2, 3];
  let edits = 0;
  for (let bits = 0; bits < 256; bits++) {
    const basis = {
      atoms: 2,
      inputs: [0, 1],
      rules: choices.filter((_, i) => bits & (1 << i)),
    };
    const truth = ids.map((w) => scalar(basis, w));
    for (let mask = 1; mask < 16; mask++) {
      const worlds = ids.filter((w) => mask & (1 << w));
      for (const atom of [0, 1]) {
        for (const sign of [1, -1]) {
          const request = { worlds, atom, sign };
          const result = answer(basis, request);
          invariant.deepEqual(result, current.answer(basis, request));
          invariant.deepEqual(
            result.signs,
            worlds.map((w) => truth[w][atom])
          );
          invariant.deepEqual(result.edits, optimal(basis, worlds, atom, sign));
          invariant.ok(replay(basis, request, structuredClone(result)));
          invariant.ok(!replay(basis, { ...request, sign: -sign }, result));
          edits++;
        }
      }
    }
  }
  const basis = {
    atoms: 13,
    inputs: Array.from({ length: 12 }, (_, i) => i),
    rules: Array.from({ length: 12 }, (_, i) => [12, i]),
  };
  const big = answer(basis, { atom: 12, sign: -1, worlds: [0, 1] });
  const p = [[[-1]]],
    raw = solve(p),
    wrong = recover([[[0], null, []]], 1);
  invariant.ok(check(p, raw) && !check(p, wrong));
  return {
    edits,
    bytes: Buffer.byteLength(JSON.stringify(big.evidence)),
    loop: { p, raw, wrong },
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify({ binary: census(), index: index(), queries: requests() })
  );
}
