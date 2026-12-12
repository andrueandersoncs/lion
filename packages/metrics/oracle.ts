/**
 * CLI entrypoint for running the Lion solver oracle against plain evaluation.
 */

import { join } from "node:path";
import { metaEval } from "@lionlang/core/evaluation";
import { Effect } from "effect";
import { load } from "./src/lion.ts";
import { cases, caseText, judge } from "./src/oracle.ts";
import { runMetricsCli } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

const META_PARITY_PROGRAMS: readonly {
  readonly name: string;
  readonly program: unknown;
}[] = [
  {
    name: "arithmetic",
    program: ["number/add", ["number/multiply", 6, 7], 3],
  },
  {
    name: "cond-branch",
    program: ["cond", [["number/greaterThan", 5, 8], "hi"], ["else", "lo"]],
  },
  {
    name: "begin-closure",
    program: [
      "begin",
      ["define", "inc", ["lambda", ["x"], ["number/add", "x", 1]]],
      ["inc", 41],
    ],
  },
];

const main = Effect.gen(function* () {
  const cliArgs = runMetricsCli(
    { knownFlags: ["json"], name: "oracle" },
    process.argv.slice(2)
  );
  const lion = yield* load(join(REPOSITORY, CORE));
  const all = cases();
  const judged = yield* Effect.forEach(all, (c) =>
    Effect.map(judge(lion, c), (verdict) => ({ c, verdict }))
  );
  const metaDisagreements: string[] = [];
  for (const entry of META_PARITY_PROGRAMS) {
    const coreVal = yield* lion.run(entry.program, lion.stdlib);
    const metaVal = metaEval(entry.program, {});
    if (JSON.stringify(coreVal) !== JSON.stringify(metaVal)) {
      metaDisagreements.push(
        `metaEval(${entry.name}): expected ${JSON.stringify(coreVal)}, got ${JSON.stringify(metaVal)}`
      );
    }
  }
  const count = (kind: string) =>
    judged.filter((__p0) => {
      const verdict = __p0.verdict;
      return verdict.kind === kind;
    }).length;
  const disagreements = [
    ...judged.flatMap((__p0) => {
      const c = __p0.c;
      const verdict = __p0.verdict;
      return verdict.kind === "disagrees"
        ? [`${caseText(c)}: ${verdict.why}`]
        : [];
    }),
    ...metaDisagreements,
  ];
  if (all.length === 0 || disagreements.length > 0 || count("undecided") > 0) {
    process.exitCode = 1;
  }
  if (cliArgs.flag("json")) {
    console.log(
      JSON.stringify(
        {
          agrees: count("agrees"),
          cases: all.length,
          disagreements,
          undecided: count("undecided"),
        },
        null,
        2
      )
    );
    return;
  }
  return console.log(
    [
      `Solver against plain code: ${all.length} cases`,
      `  agree       ${count("agrees")}`,
      `  undecided   ${count("undecided")}`,
      `solver disagreements, oracle: ${disagreements.length}`,
      ...disagreements.map((line) => `  ${line}`),
    ].join("\n")
  );
});

Effect.runPromise(main);
