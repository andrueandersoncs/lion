// Independent GF.CONFLICT holdout. Only the earlier public-history oracle
// supplies plans. Replay on the original ordered edge occurrences.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { replay } from "../forest/language.mjs";
import { enumerate } from "../forest/oracle.mjs";

const story = {
  question:
    "A cooperative must publish one dataset layout readable by an unknown legacy importer. Which layout can it guarantee, and what must it ask or change first?",
  states: [
    "indexed north",
    "indexed east",
    "indexed west",
    "unindexed north",
    "staged north",
  ],
  answers: ["compact", "wide", "split"],
  commands: ["inspect header", "stage index", "activate index"],
  notes: [
    "Every pair of importers shares a layout. Either north version together with east and west rules out all three.",
    "Only an indexed copy has a header. East may show either code. Two west mirrors report the same code. Preserve both possible runs.",
    "Staging is a no-op for indexed copies. Reply 7 is a generic acknowledgement and 1 is an explicit staging receipt. Activation is idempotent on indexed copies.",
    "The outage disables activation for a staged copy. A partial command cannot be attempted when that copy is possible.",
  ],
};
function example(outage) {
  return {
    states: 5,
    initial: [0, 1, 2, 3],
    answers: [
      [0, 2, 3, 4],
      [0, 1, 3, 4],
      [1, 2],
    ],
    commands: [
      [
        [2, 5, 2],
        [0, 9, 0],
        [1, 5, 1],
        [1, 9, 1],
        [2, 5, 2],
      ],
      [
        [3, 7, 4],
        [2, 7, 2],
        [0, 7, 0],
        [3, 1, 4],
        [1, 7, 1],
      ],
      [[0, 3, 0], [1, 3, 1], [2, 3, 2], ...(outage ? [] : [[4, 3, 0]])],
    ],
  };
}

function expected(id, game) {
  const { depth, trees } = enumerate(game);
  const traces = trees.map((tree) => replay(game, tree));
  for (const paths of traces) {
    invariant.equal(Math.max(...paths.map(([, h]) => h.length)), depth);
    for (const [, , end, answer] of paths) {
      invariant.ok(game.answers[answer].includes(end));
    }
  }
  // All nonempty subsets, even if a smaller losing subset is already known.
  const subsets = [];
  for (let mask = 1; mask < 2 ** game.initial.length; mask++) {
    const initial = game.initial.filter((_, i) => mask & (1 << i));
    subsets.push({ initial, depth: enumerate({ ...game, initial }).depth });
  }
  const losing = Array.from({ length: 4 }, (_, budget) => {
    const fails = subsets.filter((x) => x.depth === null || x.depth > budget);
    return fails
      .filter(
        ({ initial: xs }) =>
          !fails.some(
            ({ initial: ys }) =>
              ys.length < xs.length && ys.every((y) => xs.includes(y))
          )
      )
      .map((x) => x.initial);
  });
  invariant.ok(
    subsets.every((row) => row.depth === null || row.depth < losing.length)
  );
  return { id, game, depth, trees, traces, losing };
}

function freeze() {
  return [
    expected("publication", example(false)),
    expected("outage", example(true)),
  ];
}
export function hold() {
  const data = JSON.parse(
    readFileSync(new URL("./held.json", import.meta.url), "utf8")
  );
  invariant.deepEqual(data, { story, rows: freeze() });
  return data.rows;
}
if (import.meta.main) {
  console.log(
    JSON.stringify({
      story,
      rows: process.argv.includes("--freeze") ? freeze() : hold(),
    })
  );
}
