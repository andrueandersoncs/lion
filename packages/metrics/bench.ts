// Generated from specs/metrics/bench-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/bench.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Effect } from "effect";
import { type Benchmark, BENCHMARKS, timeOf } from "./src/benchmarks.ts";
import { withCheckout } from "./src/checkout.ts";
import { load } from "./src/lion.ts";
import { assertKnownFlags, readArguments, selectByNameWords, table } from "./src/report.ts";
import { commitOf, CORE, REPOSITORY } from "./src/sources.ts";

type Times = readonly (number | undefined)[];

const args = readArguments(process.argv.slice(2), ["against", "source"]);

const ref = args.option("against");

const commit = ref === undefined ? undefined : commitOf(ref);

const chosen = selectByNameWords(BENCHMARKS, args.rest);

const source = args.option("source");

const timesHere = (source: string, benchmarks: readonly Benchmark[]) =>
  Effect.flatMap(load(source), ((lion) => Effect.forEach(benchmarks, ((benchmark) => timeOf(lion, benchmark)))));

const times = (source: string) =>
  Effect.sync(((): Times => {
  const __d0 = spawnSync(process.execPath, [import.meta.filename, "--source", source, ...(args.rest)], { "encoding": "utf8" });
  const status = __d0.status;
  const stderr = __d0.stderr;
  const stdout = __d0.stdout;
  if (status !== 0) {
    {
      throw new Error(`Timing ${source} failed: ${stderr}`);
    }
  }
  const lines = (stdout.trim()).split("\n");
  return ((JSON.parse((lines.at(-1) ?? "[]")) as (number | null)[])).map(((time) => time ?? undefined));
}));

const milliseconds = (time: number | undefined) =>
  time === undefined ? "fails" : `${time.toFixed(1)} ms`;

const ratio = (before: number | undefined, now: number | undefined) =>
  (before === undefined) || (now === undefined) ? "" : `${((before / now)).toFixed(2)}×`;

const main = Effect.gen(function* () {
  if ((ref !== undefined) && (commit === undefined)) {
    {
      console.error(`git knows no commit called "${ref}".`);
      process.exitCode = 1;
      return;
    }
  }
  const before = (ref === undefined) || (commit === undefined) ? undefined : (yield* withCheckout(commit, ((directory) => times(join(directory, CORE)))));
  const now = yield* times(join(REPOSITORY, CORE));
  const compared = (ref !== undefined) && (before !== undefined);
  console.log(table([["benchmark", ...((compared ? [ref] : [])), "now", ...((compared ? ["speed"] : []))], ...(chosen.map(((__p0, index) => {
  const name = __p0.name;
  return [name, ...((before === undefined ? [] : [milliseconds(before[index])])), milliseconds(now[index]), ...((before === undefined ? [] : [ratio(before[index], now[index])]))];
})))]));
  if (compared) {
    {
      console.log("\nspeed: how many times as fast the working tree is.");
    }
  }
});

assertKnownFlags("bench", args, []);

if (source === undefined) {
  {
    await Effect.runPromise(main);
  }
} else {
  {
    const measured = await Effect.runPromise(timesHere(source, chosen));
    console.log(JSON.stringify(measured.map(((time) => time ?? null))));
  }
}
