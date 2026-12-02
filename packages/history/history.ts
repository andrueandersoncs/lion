/**
 * The command line of the model of Lion's development.
 *
 *   bun run history write          build the model and write every page history/outputs.json names
 *   bun run history check          build the model, and fail when a check finds something or a page is out of date
 *   bun run history plan <topic>        evaluate a plan note's Lion assertions and probes to check completion
 *   bun run history merge-probes <ref>  fold legacy probes.json from <ref> into probes/*.json
 *   bun run history ask <lion>          evaluate a Lion expression, or a file holding one, against the model
 */
import { existsSync, readFileSync } from "node:fs";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Cause, Effect, Exit } from "effect";
import { buildModel, savedModel } from "./src/model.ts";
import { checkModel, pagesOf, writePages } from "./src/pages.ts";
import { checkPlan } from "./src/plan.ts";
import { mergeProbesFromRef } from "./src/probes.ts";
import { REPOSITORY } from "./src/record.ts";

const USAGE =
  "Usage: bun run history write | check | plan <topic or file> | merge-probes <ref> | ask <expression or file>";

/** What a command printed, and whether it succeeded. */
interface Outcome {
  readonly ok: boolean;
  readonly text: string;
}

const expressionOf = (argument: string): unknown =>
  JSON.parse(
    existsSync(argument) ? readFileSync(argument, "utf8") : argument
  ) as unknown;

const COMMANDS: Record<
  string,
  (argument?: string) => Effect.Effect<Outcome, unknown>
> = {
  ask: (argument) =>
    argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : Effect.gen(function* () {
          const database = yield* savedModel(REPOSITORY);
          const value = yield* run(expressionOf(argument) as never, stdlib, {
            database,
          });
          return { ok: true, text: JSON.stringify(value, null, 2) };
        }),
  check: () =>
    Effect.gen(function* () {
      const built = yield* buildModel(REPOSITORY);
      const { ok, text } = yield* checkModel(built, REPOSITORY);
      return { ok, text };
    }),
  "merge-probes": (argument) =>
    argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : Effect.sync(() => {
          const { added, updated } = mergeProbesFromRef(REPOSITORY, argument);
          return {
            ok: true,
            text: `Merged legacy probes from ${argument}: ${added} added, ${updated} updated into history/research/probes/*.json.`,
          };
        }),
  plan: (argument) =>
    argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : checkPlan(REPOSITORY, argument),
  write: () =>
    Effect.gen(function* () {
      const built = yield* buildModel(REPOSITORY);
      if (built.problems.length > 0) {
        const { text } = yield* checkModel(built, REPOSITORY, {});
        return {
          ok: false,
          text: `${text}\nNo page was written: the model is missing the notes above.`,
        };
      }
      const pages = yield* pagesOf(built.database, REPOSITORY);
      const written = writePages(pages, REPOSITORY);
      const { ok, text } = yield* checkModel(built, REPOSITORY, pages);
      return {
        ok,
        text: [...written.map((page) => `wrote ${page}`), text].join("\n"),
      };
    }),
};

const [command = "", argument] = process.argv.slice(2);
const chosen = COMMANDS[command];
const exit = await Effect.runPromiseExit(
  chosen === undefined
    ? Effect.succeed({ ok: false, text: USAGE })
    : chosen(argument)
);

if (Exit.isSuccess(exit)) {
  (exit.value.ok ? console.log : console.error)(exit.value.text);
  process.exitCode = exit.value.ok ? 0 : 1;
} else {
  const error = Cause.squash(exit.cause);
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
