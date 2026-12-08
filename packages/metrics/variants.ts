// Generated from specs/metrics/variants-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/variants.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { join } from "node:path";
import { Effect } from "effect";
import { load } from "./src/lion.ts";
import { runMetricsCli } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";
import { programsOf } from "./src/variants.ts";

const main = Effect.gen(function* () {
  const cliArgs = runMetricsCli({ "knownFlags": ["json"], "name": "variants" }, process.argv.slice(2));
  yield* load(join(REPOSITORY, CORE));
  const __d1 = (yield* Effect.promise((() => import(join(REPOSITORY, CORE, "analysis/lint.ts"))))) as {
    lint: (
      program: unknown
    ) => Effect.Effect<readonly { at: string; warning: string }[]>;
  };
  const lint = __d1.lint;
  const programs = programsOf(REPOSITORY, join(REPOSITORY, "out", "capability", "agents"));
  const found = yield* Effect.forEach(programs, ((__p0) => {
  const program = __p0.program;
  const where = __p0.where;
  return Effect.map(lint(program), ((linted) => linted.map(((each) => ({ ...(each), where })))));
}));
  const warned = found.flat();
  if (cliArgs.flag("json")) {
    {
      console.log(JSON.stringify({ "programs": programs.length, warned }, null, 2));
      return;
    }
  }
  return console.log(([`Lints asked of ${programs.length} programs`, `known mistakes found, programs: ${warned.length}`, ...(warned.map(((each) => `  ${each.where} at ${each.at}: ${each.warning}`)))]).join("\n"));
});

Effect.runPromise(main);
