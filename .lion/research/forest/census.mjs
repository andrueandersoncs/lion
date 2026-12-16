import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { valid } from "../strategy/check.mjs";
import { games } from "../strategy/oracle.mjs";
import { search } from "../strategy/solve.mjs";
import { accepts } from "./check.mjs";
import { forest, replay } from "./language.mjs";
import { atDepth, enumerate } from "./oracle.mjs";

export function inspect(game, family, expected) {
  invariant.equal(family.count, BigInt(expected.length));
  const picked = new Set();
  for (const [i, tree] of expected.entries()) {
    const actual = family.at(BigInt(i));
    invariant.deepEqual(actual, tree);
    picked.add(JSON.stringify(actual));
    const outcomes = replay(game, actual);
    invariant.ok(
      outcomes.length > 0 &&
        outcomes.every(
          ([, , state, answer]) =>
            answer !== null && game.answers[answer].includes(state)
        )
    );
  }
  invariant.equal(picked.size, expected.length);
}
export function check(game) {
  const { depth, trees } = enumerate(game);
  const answer = forest(game);
  invariant.equal(answer.depth, depth);
  inspect(game, answer, trees);
  invariant.ok(valid(game, answer.certificate));
  const { certificate, evidence } = search(game);
  invariant.ok(
    same(certificate, answer.certificate) && same(evidence, answer.evidence)
  );
  invariant.deepEqual(
    [...new Set(trees.map((t) => t[0]))],
    certificate.rows[0][2]
  );
  for (const tree of trees) {
    invariant.ok(accepts(game, certificate, tree));
    invariant.ok(!accepts(game, certificate, [game.commands.length, tree[1]]));
  }
  if (depth !== null) {
    for (let i = 0; i < depth; i++) {
      inspect(game, answer.bounded(i), atDepth(game, i));
      invariant.equal(answer.bounded(i).count, 0n);
    }
  }
  return { depth, trees };
}
export function census() {
  const hash = createHash("sha256"),
    cases = {};
  let tested = 0,
    wins = 0,
    tied = 0,
    programs = 0,
    tiedFirst = 0,
    extra = 0;
  for (const game of games()) {
    tested++;
    const result = check(game);
    const { trees } = result;
    const count = trees.length;
    cases[count] = (cases[count] ?? 0) + 1;
    programs += count;
    if (count) {
      wins++;
    }
    if (count > 1) {
      tied++;
    }
    const roots = new Set(trees.map((t) => t[0])).size;
    if (roots > 1) {
      tiedFirst++;
    }
    if (count > roots) {
      extra++;
    }
    hash.update(JSON.stringify([game, result]));
  }
  return {
    tested,
    wins,
    tiedFirst,
    tied,
    programs,
    extra,
    cases,
    digest: hash.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(census()));
}
