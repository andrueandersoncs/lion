/**
 * Static multi-file module bundler command (`lion bundle`) and filesystem resolver.
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  type BundleResult,
  bundleProgram,
  type ModuleResolver,
} from "@lionlang/core/analysis";
import { readJson, writeJson } from "@lionlang/core/evaluation";
import type { LionExpressionType } from "@lionlang/core/schemas";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

/** Creates a filesystem-backed module resolver that preserves exact JSON numbers. */
export const createFsModuleResolver = (): ModuleResolver => ({
  load: async (id) => {
    const text = await readFile(id, "utf8");
    return Effect.runPromise(readJson(text)) as Promise<LionExpressionType>;
  },
  resolve: (specifier, fromId) => resolve(dirname(fromId), specifier),
});

/** Bundles a Lion entry file and all its top-level `["import", ...]` dependencies. */
export const bundleFile = (entryPath: string): Promise<BundleResult> =>
  bundleProgram(resolve(entryPath), createFsModuleResolver());

const entryArg = Argument.String("entry").pipe(
  Argument.withDescription("Entry Lion JSON file to bundle")
);

const outFlag = Flag.String("out").pipe(
  Flag.withAlias("o"),
  Flag.withDescription("Write bundled JSON to <path> instead of stdout"),
  Flag.optional
);

const prettyFlag = Flag.Boolean("pretty").pipe(
  Flag.withDescription("Pretty-print bundled JSON with 2-space indentation"),
  Flag.withDefault(false)
);

/** CLI command `lion bundle <entry> [--out <path>] [--pretty]`. */
export const bundleCommand = Command.make(
  "bundle",
  {
    entry: entryArg,
    out: outFlag,
    pretty: prettyFlag,
  },
  Effect.fn(
    function* (args) {
      const bundled = yield* Effect.tryPromise({
        catch: (cause) => cause,
        try: () => bundleFile(args.entry),
      });
      const text = yield* writeJson(
        bundled.program,
        args.pretty ? 2 : undefined
      );
      const outPath = Option.getOrUndefined(args.out);
      if (outPath !== undefined) {
        yield* Effect.tryPromise({
          catch: (cause) => cause,
          try: () => writeFile(outPath, `${text}\n`, "utf8"),
        });
        return yield* Console.log(
          JSON.stringify({
            modules: bundled.modules,
            out: outPath,
          })
        );
      }
      return yield* Console.log(text);
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    'Resolve top-level ["import", ...] forms into a single self-contained Lion JSON program'
  )
);
