// Generated from specs/metrics/try-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/try.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { type Attempt, attemptLine } from "./src/corpus-agents.ts";
import { evaluate, load } from "./src/lion.ts";
import { runMetricsCli } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

const cliArgs = runMetricsCli({ "knownFlags": ([] as readonly string[]), "name": "try" }, process.argv.slice(2));

const folder = cliArgs.rest[0] ?? process.cwd();

const readJson = (name: string): { value: unknown } | { error: string } => {
  const path = join(folder, name);
  if (!(existsSync(path))) {
    {
      return { "error": `There is no ${name} in ${folder}.` };
    }
  }
  try {
    {
      return { "value": (JSON.parse(readFileSync(path, "utf8")) as unknown) };
    }
  } catch (error) {
    {
      return { "error": `${name} is not JSON: ${((error as Error)).message}` };
    }
  }
};

const shown = (value: unknown): string => {
  if ((typeof value) === "function") {
    {
      return "a function";
    }
  }
  try {
    {
      return JSON.stringify(value, null, 1) ?? String(value);
    }
  } catch (_err) {
    {
      return String(value);
    }
  }
};

const tried = (attempt: Attempt) => {
  const log = process.env.LION_ATTEMPTS;
  if (log !== undefined) {
    {
      appendFileSync(log, attemptLine(attempt));
    }
  }
};

const main = Effect.gen(function* () {
  const program = readJson("solution.json");
  const inputs = existsSync(join(folder, "inputs.json")) ? readJson("inputs.json") : { "value": {  } };
  const failure = (("error" in program) && program.error) || (("error" in inputs) && inputs.error);
  if (failure) {
    {
      tried({ "error": failure, "ok": false });
      console.log(failure);
      process.exitCode = 1;
      return;
    }
  }
  const lion = yield* load(join(REPOSITORY, CORE));
  const outcome = yield* evaluate(lion, ((program as { value: unknown })).value, { "environment": ((inputs as { value: Record<string, unknown> })).value });
  const written = ((program as { value: unknown })).value;
  if (outcome.ok) {
    {
      tried({ "ok": true, "program": written });
      console.log(shown(outcome.value));
      return;
    }
  }
  tried({ "error": outcome.error, "ok": false, "program": written });
  console.log(`The program failed: ${outcome.error}`);
  process.exitCode = 1;
});

Effect.runPromise(main);
