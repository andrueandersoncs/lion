#!/usr/bin/env node
// Benchmarks Lion's explicit-state `proof/liveness` BFS throughput and output size
// on a 3-counter concurrent model at N = 10 (1,000 states), N = 16 (4,096 states),
// and N = 20 (8,000 states), writing research/sources/lion-bench-es-bfs-2026-12-02.txt.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emitOrSnapshot } from "../safe-runner.mjs";

const cli = join("packages", "cli", "dist", "bin.mjs");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const coreVer = JSON.parse(
  readFileSync("packages/core/package.json", "utf8")
).version;
const cliVer = JSON.parse(
  readFileSync("packages/cli/package.json", "utf8")
).version;
const day = new Date().toISOString().slice(0, 10);

const makeProgram = (n) => [
  "begin",
  [
    "define",
    "res",
    [
      "proof/liveness",
      {
        init: ["array/make", { a: 0, b: 0, c: 0 }],
        step: [
          "lambda",
          ["s"],
          [
            "array/make",
            {
              action: "incA",
              to: {
                a: [
                  "number/remainder",
                  ["number/add", ["object/get", "s", "a"], 1],
                  n,
                ],
                b: ["object/get", "s", "b"],
                c: ["object/get", "s", "c"],
              },
            },
            {
              action: "incB",
              to: {
                a: ["object/get", "s", "a"],
                b: [
                  "number/remainder",
                  ["number/add", ["object/get", "s", "b"], 1],
                  n,
                ],
                c: ["object/get", "s", "c"],
              },
            },
            {
              action: "incC",
              to: {
                a: ["object/get", "s", "a"],
                b: ["object/get", "s", "b"],
                c: [
                  "number/remainder",
                  ["number/add", ["object/get", "s", "c"], 1],
                  n,
                ],
              },
            },
          ],
        ],
        invariant: [
          "lambda",
          ["s"],
          ["number/lessThan", ["object/get", "s", "a"], n],
        ],
        maxStates: n * n * n + 10,
      },
    ],
  ],
  {
    checkedStates: ["object/get", "res", "checkedStates"],
    checkedTransitions: ["object/get", "res", "checkedTransitions"],
    returnedEdges: ["array/length", ["object/get", "res", "edges"]],
    holds: ["object/get", "res", "holds"],
  },
];

const lines = [
  `Lion explicit-state proof/liveness BFS benchmark at commit ${commit} (@lionlang/core ${coreVer}, @lionlang/cli ${cliVer}), ${day}.`,
  "",
];

for (const n of [10, 16, 20]) {
  const prog = JSON.stringify(makeProgram(n));
  const t0 = performance.now();
  const out = execFileSync("node", [cli, "-e", prog], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ms = Math.round((performance.now() - t0) * 10) / 10;
  const parsed = JSON.parse(out);
  const states = parsed.checkedStates;
  const transitions = parsed.checkedTransitions;
  const statesPerSec = Math.round((states / ms) * 1000);
  lines.push(
    `N=${n}: checkedStates=${states}, checkedTransitions=${transitions}, returnedEdges=${parsed.returnedEdges}, wall_ms=${ms}, states_per_sec=${statesPerSec}, holds=${parsed.holds}`
  );
}

const outPath = "research/sources/lion-bench-es-bfs-2026-12-02.txt";
emitOrSnapshot(process.cwd(), outPath, `${lines.join("\n")}\n`);
