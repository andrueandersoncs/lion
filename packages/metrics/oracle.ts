// Generated from specs/metrics/oracle-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for running the Lion solver oracle against plain evaluation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { join } from "node:path";
import { Effect } from "effect";
import { load } from "./src/lion.ts";
import { cases, caseText, judge } from "./src/oracle.ts";
import { runMetricsCli } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

const main = Effect.gen(function* () {
  const cliArgs = runMetricsCli({ "knownFlags": ["json"], "name": "oracle" }, process.argv.slice(2));
  const lion = yield* load(join(REPOSITORY, CORE));
  const all = cases();
  const judged = yield* Effect.forEach(all, ((c) => Effect.map(judge(lion, c), ((verdict) => ({ c, verdict })))));
  const count = (kind: string) => (judged.filter(((__p0) => {
  const verdict = __p0.verdict;
  return verdict.kind === kind;
}))).length;
  const disagreements = judged.flatMap(((__p0) => {
  const c = __p0.c;
  const verdict = __p0.verdict;
  return verdict.kind === "disagrees" ? [`${caseText(c)}: ${verdict.why}`] : [];
}));
  if (cliArgs.flag("json")) {
    {
      console.log(JSON.stringify({ "agrees": count("agrees"), "cases": all.length, disagreements, "undecided": count("undecided") }, null, 2));
      return;
    }
  }
  return console.log(([`Solver against plain code: ${all.length} cases`, `  agree       ${count("agrees")}`, `  undecided   ${count("undecided")}`, `solver disagreements, oracle: ${disagreements.length}`, ...(disagreements.map(((line) => `  ${line}`)))]).join("\n"));
});

Effect.runPromise(main);
