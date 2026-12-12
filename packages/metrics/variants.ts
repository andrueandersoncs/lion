import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { load } from "./src/lion.ts";
import { runMetricsCli } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";
import { programsOf } from "./src/variants.ts";

const main = Effect.gen(function* () {
  const cliArgs = runMetricsCli(
    { knownFlags: ["json"], name: "variants" },
    process.argv.slice(2)
  );
  yield* load(join(REPOSITORY, CORE));
  const __d1 = (yield* Effect.promise(
    () => import(join(REPOSITORY, CORE, "analysis/lint.ts"))
  )) as {
    lint: (
      program: unknown
    ) => Effect.Effect<readonly { at: string; warning: string }[]>;
  };
  const lint = __d1.lint;
  const programs = programsOf(REPOSITORY);
  const found = yield* Effect.forEach(programs, (__p0) => {
    const program = __p0.program;
    const where = __p0.where;
    return Effect.map(lint(program), (linted) =>
      linted.map((each) => ({ ...each, where }))
    );
  });
  const warned = found.flat();
  const expected = JSON.parse(
    readFileSync(join(REPOSITORY, "policy/variant-diagnostics.json"), "utf8")
  ) as typeof warned;
  const canonical = (rows: typeof warned) =>
    rows
      .map(({ at, where, warning }) => JSON.stringify([where, at, warning]))
      .sort();
  if (
    !programs.length ||
    JSON.stringify(canonical(expected)) !== JSON.stringify(canonical(warned))
  ) {
    console.error(
      "Program diagnostics changed. Review new and resolved warnings."
    );
    process.exitCode = 1;
  }
  if (cliArgs.flag("json")) {
    console.log(JSON.stringify({ programs: programs.length, warned }, null, 2));
    return;
  }
  return console.log(
    [
      `Lints asked of ${programs.length} programs`,
      `known mistakes found, programs: ${warned.length}`,
      ...warned.map((each) => `  ${each.where} at ${each.at}: ${each.warning}`),
    ].join("\n")
  );
});

Effect.runPromise(main);
