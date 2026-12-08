// Generated from specs/metrics/pairs-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for running Lion interop-pair checks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { join } from "node:path";
import { Effect } from "effect";
import { runGrid } from "./src/grid.ts";
import { load } from "./src/lion.ts";
import { isSurprise, type PairCell, pairOf, pairsOf, singlesOf, summarizePairs } from "./src/pairs.ts";
import { runMetricsCli } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

const main = Effect.gen(function* () {
  const cliArgs = runMetricsCli({ "knownFlags": ["json"], "name": "pairs" }, process.argv.slice(2));
  const lion = yield* load(join(REPOSITORY, CORE));
  const singles = singlesOf((yield* runGrid(lion)));
  const cells = [] as PairCell[];
  for (const __item2 of pairsOf()) {
    {
      const outer = __item2[0];
      const inner = __item2[1];
      cells.push(...((yield* pairOf(lion, outer, inner))));
    }
  }
  const summary = summarizePairs(cells, singles);
  const surprises = cells.filter(((cell) => isSurprise(cell, singles)));
  if (cliArgs.flag("json")) {
    {
      console.log(JSON.stringify({ summary, surprises }, null, 2));
      return;
    }
  }
  console.log(([`Pairs of the grid's rows: ${summary.pairs}, in ${summary.cells} cells`, `  same as plain code  ${summary.same}`, `  plain code fails    ${summary.absent}`, `  exceptions          ${summary.exceptions}`, `surprising pairs, grid: ${summary.surprises}`]).join("\n"));
  const byPair = new Map<string, PairCell[]>();
  for (const cell of surprises) {
    {
      const pair = `${cell.outer} of ${cell.inner}`;
      byPair.set(pair, [...((byPair.get(pair) ?? [])), cell]);
    }
  }
  for (const __item3 of byPair) {
    {
      const pair = __item3[0];
      const found = __item3[1];
      console.log(`\n${pair}`);
      for (const cell of found) {
        {
          console.log(`  ${cell.position}: ${cell.verdict}, ${cell.detail ?? ""}`);
        }
      }
    }
  }
});

Effect.runPromise(main);
