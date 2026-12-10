/**
 * CLI `holes` command for inspecting unfilled typed, pending-change, and merge-conflict holes.
 */

import { readFile } from "node:fs/promises";
import { extractHoles } from "@lionlang/core/analysis/lint";
import { runIncomplete } from "@lionlang/core/evaluation/incomplete";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { Console, Effect } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

/** Wraps an arbitrary failure into a CLI UserError. */
export const toUserError = (cause: unknown): CliError.UserError => {
  return cause instanceof CliError.UserError
    ? cause
    : new CliError.UserError({ cause });
};

/** Inspects typed, pending-change, and merge-conflict holes in a Lion JSON program. */
export const holesCommand = Command.make(
  "holes",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Path to a Lion JSON program")
    ),
    live: Flag.Boolean("live").pipe(
      Flag.withDescription(
        "Evaluate live incomplete membranes and include live lexical scope bindings and partial result"
      ),
      Flag.withDefault(false)
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const raw = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.file, "utf8"),
      });
      const prog = yield* readJson(raw).pipe(Effect.mapError(toUserError));
      const staticHoles = extractHoles(prog);
      if (args.live) {
        const liveReport = yield* runIncomplete(prog, stdlib);
        return yield* Console.log(
          JSON.stringify({ holes: staticHoles, live: liveReport }, null, 2)
        );
      }
      return yield* Console.log(JSON.stringify(staticHoles, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "List all unfilled typed, pending-change, and merge-conflict func/hole expressions in a Lion JSON program"
  )
);
