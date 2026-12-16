import invariant from "node:assert/strict";
import { read } from "./grant.mjs";
import { evaluate } from "./language.mjs";
import { nodes } from "./metrics.mjs";

const expression = await read("public.json");
const run = (x) => evaluate(expression, x).value;
const functions = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
];
const rows = (f) => f.map((value, i) => ({ history: [i], value }));
const plan = (visible, f) => ({
  visible,
  steps: [[{ history: [], value: { done: false, command: "clear" } }]],
  finish: rows(f),
});
const wins = (visible, f) => run(plan(visible, f)).every((r) => r.test.must);
const signature = [true, false]
  .map((v) => Number(functions.some((f) => wins(v, f))))
  .join("");
invariant.equal(signature, "10");
const p = plan(true, [0, 1]);
for (const finish of [p.finish.slice(0, 1), p.finish.concat(p.finish[1])]) {
  invariant.throws(() => run({ ...p, finish }), /Missing or invalid key -1/);
}
// A dollar sign in the supplied policy is data, even in an early return.
const done = { history: [], value: { done: true, answer: "$start" } };
const early = run({ ...p, steps: [[done], []], finish: [] });
invariant.deepEqual(
  early.map((r) => r.leaves[0].answer),
  ["$start", "$start"]
);
invariant(early.every((r) => !r.test.may));
let compositions = 0;
for (const f of functions) {
  for (const g of functions) {
    const first = run(plan(true, f));
    // A pure continuation on the public answer. Compare with a single
    // strategy whose terminal table has already been composed.
    const next = [
      "$map",
      "$first",
      [
        "fn",
        ["r"],
        [
          "$map",
          "$r.leaves",
          [
            "fn",
            ["l"],
            [
              "if",
              "$l.blocked",
              "$l",
              {
                blocked: false,
                world: "$l.world",
                answer: ["get", "$g", "$l.answer"],
              },
            ],
          ],
        ],
      ],
    ];
    const composed = evaluate(next, { first, g }).value;
    invariant.deepEqual(
      composed,
      run(
        plan(
          true,
          f.map((b) => g[b])
        )
      ).map((r) => r.leaves)
    );
    compositions++;
  }
}
console.log(
  JSON.stringify({
    signature,
    missingRejected: true,
    compositions,
    nodes: nodes(expression),
  })
);
