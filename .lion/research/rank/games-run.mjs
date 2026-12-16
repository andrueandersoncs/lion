import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { enumerate } from "../forest/oracle.mjs";
import slack from "../forest/slack.json";
import { games as binary } from "../strategy/oracle.mjs";
import { check } from "./check.mjs";
import { question } from "./games.mjs";
import { solve } from "./rank.mjs";

function compare(game) {
  const { program, plans } = question(game);
  const cert = solve(program);
  invariant.equal(check(program, cert), true);
  const result = plans(cert);
  invariant.deepEqual(result, enumerate(game));
  // These games have only positive premises. A loss is a supported denial.
  invariant.equal(cert[0][1], result.depth === null ? 0 : program.length + 1);
  return { program, cert, result };
}

function examples() {
  const sensor = (edges) => ({
    states: 2,
    initial: [0, 1],
    answers: [[0], [1]],
    commands: [edges],
  });
  const informative = sensor([
    [0, 7, 0],
    [1, 3, 1],
  ]);
  const silent = sensor([
    [0, 7, 0],
    [1, 7, 1],
  ]);
  const blocked = sensor([[0, 7, 0]]);
  const common = { ...silent, answers: [...silent.answers, [0, 1]] };
  const rows = Object.fromEntries(
    Object.entries({ informative, silent, blocked, common, slack }).map(
      ([name, game]) => [name, { game, ...compare(game) }]
    )
  );
  invariant.deepEqual(rows.informative.result.trees, [
    [
      0,
      [
        [7, [-1, []]],
        [3, [-2, []]],
      ],
    ],
  ]);
  invariant.deepEqual(rows.silent.program, [[[0]]]);
  invariant.deepEqual(rows.blocked.program, [[]]);
  invariant.deepEqual(rows.common.result, { depth: 0, trees: [[-3, []]] });
  invariant.equal(rows.slack.result.trees.length, 2);
  return rows;
}

export function games() {
  const sum = createHash("sha256");
  const stats = {
    tested: 0,
    accepted: 0,
    wins: 0,
    programs: 0,
    tied: 0,
    tiedFirst: 0,
    extra: 0,
  };
  for (const game of binary()) {
    stats.tested++;
    const { result } = compare(game);
    stats.accepted++;
    const n = result.trees.length;
    const roots = new Set(result.trees.map(([move]) => move)).size;
    stats.wins += Number(n > 0);
    stats.programs += n;
    stats.tied += Number(n > 1);
    stats.tiedFirst += Number(roots > 1);
    stats.extra += Number(n > roots);
    sum.update(JSON.stringify([game, result]));
  }
  const digest = sum.digest("hex");
  // The earlier GF.FOREST record binds every input and ordered answer.
  invariant.equal(
    digest,
    "e53f486aa5aea316c626671fa0dc6198cddba5ea36cebfb4093632fa38954ed4"
  );
  return { ...stats, digest, examples: examples() };
}

if (import.meta.main) {
  console.log(JSON.stringify(games()));
}
