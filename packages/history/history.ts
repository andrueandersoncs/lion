/**
 * The command line of the model of Lion's development.
 *
 *   bun run history write          build the model and write every page history/outputs.json names
 *   bun run history check          build the model, and fail when a check finds something or a page is out of date
 *   bun run history plan <topic>        evaluate a plan note's Lion assertions and probes to check completion
 *   bun run history new-note <topic> [--friction]  scaffold a schema-valid plan note + starter probe (and optional friction ledger)
 *   bun run history at-risk [ref]       evaluate existing probes reading files changed since <ref> (default HEAD)
 *   bun run history unclaimed [ref]     list feat/fix commits in <ref>..HEAD (default main) lacking a history claim
 *   bun run history merge-probes <ref>  fold legacy probes.json from <ref> into probes/*.json
 *   bun run history ask <lion>          evaluate a Lion expression, or a file holding one, against the model
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Cause, Effect, Exit } from "effect";
import { buildFilteredTurboDirArgs } from "../metrics/src/dist-freshness.ts";
import {
  checkCachedPages,
  findStaleBuiltPackages,
  historyFingerprint,
  historyQueryFingerprint,
  isHistoryCacheDisabled,
  readQueryCache,
  readReportCache,
  writeQueryCache,
  writeReportCache,
} from "./src/cache.ts";
import { checkBuiltDistFreshness } from "./src/dist-freshness.ts";
import { buildModel, savedModel } from "./src/model.ts";
import { checkModel, pagesOf, reportTextsOf, writePages } from "./src/pages.ts";
import {
  checkAtRiskProbes,
  checkPlan,
  checkUnclaimedCommits,
  parseAtRiskArgs,
  parseNewNoteArgs,
  writePlanScaffold,
} from "./src/plan.ts";
import { mergeProbesFromRef } from "./src/probes.ts";
import {
  claimsOf,
  type Notes,
  REPOSITORY,
  readEntries,
  SHIPPED_CLAIMS_QUERY,
} from "./src/record.ts";
import { RESEARCH } from "./src/research.ts";

const USAGE =
  "Usage: bun run history write | check | plan <topic or file> | new-note <topic> [--area <area>] [--behavior <word>] [--title <title>] [--friction] | at-risk [--staged | ref] | unclaimed [ref] | merge-probes <ref> | ask <expression or file>";

/** What a command printed, and whether it succeeded. */
interface Outcome {
  readonly ok: boolean;
  readonly text: string;
}

/**
 * Returns `true` when a command should verify built `dist/` freshness inside
 * `withFreshDist`. Skips redundant checks when the parent CLI process already
 * rebuilt and re-execed (`LION_DIST_REFRESHED=1` or `LION_HISTORY_REEXECED=1`)
 * or when `LION_ALLOW_STALE_DIST=1` is explicitly set.
 */
export const shouldCheckDistFreshnessInCommand = (
  env: NodeJS.ProcessEnv = process.env
): boolean =>
  env.LION_DIST_REFRESHED !== "1" &&
  env[REEXEC_ENV_VAR] !== "1" &&
  env.LION_ALLOW_STALE_DIST !== "1";

let distVerifiedThisRun = false;

const withFreshDist = (
  runCommand: () => Effect.Effect<Outcome, unknown>
): Effect.Effect<Outcome, unknown> => {
  if (!distVerifiedThisRun && shouldCheckDistFreshnessInCommand()) {
    const rebuilt = ensureBuiltPackagesFresh(REPOSITORY);
    if (!rebuilt.ok) {
      return Effect.succeed({
        ok: false,
        text: `Failed to rebuild stale workspace package(s): ${rebuilt.rebuilt.join(", ")}`,
      });
    }
    const freshness = checkBuiltDistFreshness(REPOSITORY);
    if (!freshness.ok) {
      return Effect.succeed({
        ok: false,
        text: freshness.message ?? "Built dist/ is stale. Run: bun run build",
      });
    }
    distVerifiedThisRun = true;
  }
  return runCommand();
};

const expressionOf = (argument: string): unknown =>
  JSON.parse(
    existsSync(argument) ? readFileSync(argument, "utf8") : argument
  ) as unknown;

/**
 * Warms the content-addressed query cache for `SHIPPED_CLAIMS_QUERY` directly
 * from an already-built model database when no commit-naming claim was filtered
 * out as `unsaid` (guaranteeing exact equivalence with `ask(sources, query)`).
 */
const warmShippedClaimsCache = (built: {
  readonly database: Parameters<typeof pagesOf>[0];
  readonly unsaid: readonly string[];
}) =>
  Effect.gen(function* () {
    const fingerprint = historyQueryFingerprint(
      REPOSITORY,
      SHIPPED_CLAIMS_QUERY
    );
    if (fingerprint === undefined) {
      return;
    }
    const unsaidSet = new Set(built.unsaid);
    const unsaidHasCommits =
      unsaidSet.size > 0 &&
      readEntries(REPOSITORY).some(
        (entry) =>
          entry.path.startsWith("history/notes/") &&
          claimsOf(entry.path, entry.data as Notes).some(
            (claim) =>
              unsaidSet.has(claim.id) &&
              claim.commits !== undefined &&
              claim.commits.length > 0
          )
      );
    if (unsaidHasCommits) {
      return;
    }
    const value = yield* run(SHIPPED_CLAIMS_QUERY as never, stdlib, {
      database: built.database,
    });
    const entries = readQueryCache(REPOSITORY);
    entries[JSON.stringify(SHIPPED_CLAIMS_QUERY)] = { fingerprint, value };
    writeQueryCache(REPOSITORY, entries);
  });

export const EVALUATOR_COMMANDS: ReadonlySet<string> = new Set([
  "ask",
  "at-risk",
  "check",
  "plan",
  "write",
]);

export const REEXEC_ENV_VAR = "LION_HISTORY_REEXECED";

/** True when a `history` CLI subcommand evaluates Lion probes/models against built `dist/`. */
export const needsFreshDistForCommand = (command: string): boolean =>
  EVALUATOR_COMMANDS.has(command);

/**
 * Returns `true` when an evaluator command just rebuilt one or more stale
 * workspace packages and must re-exec in a fresh process so Bun loads the
 * newly compiled `@lionlang/core/dist` instead of stale in-memory ESM exports.
 */
export const shouldReexecAfterAutoBuild = (
  command: string,
  rebuilt: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): boolean =>
  EVALUATOR_COMMANDS.has(command) &&
  rebuilt.length > 0 &&
  env[REEXEC_ENV_VAR] !== "1" &&
  env.LION_DIST_REFRESHED !== "1";

const cachedCheckOutcome = (
  fingerprint: string | undefined
): Outcome | undefined => {
  if (
    fingerprint === undefined ||
    !existsSync(join(REPOSITORY, RESEARCH, "model.json"))
  ) {
    return undefined;
  }
  const cached = readReportCache(REPOSITORY);
  if (
    cached === undefined ||
    cached.fingerprint !== fingerprint ||
    !cached.ok
  ) {
    return undefined;
  }
  const outOfDate = checkCachedPages(REPOSITORY, cached.pages);
  if (outOfDate.length === 0) {
    return { ok: true, text: cached.checkText };
  }
  return {
    ok: false,
    text: [
      ...outOfDate.map(
        (name) =>
          `✗ ${name} is not what the model writes. Run: bun run history write`
      ),
      "The model does not hold.",
    ].join("\n"),
  };
};

/**
 * Automatically rebuilds only stale `dist/`-producing workspace packages via
 * filtered Turbo (`--filter=./packages/<pkg>`) whenever any `dist/` is missing
 * or older than non-test `src/` or `package.json`, keeping tracked docs files
 * untouched. Set `LION_SKIP_AUTO_BUILD=1` to bypass.
 */
export const ensureBuiltPackagesFresh = (
  repository: string,
  runBuild?: (cwd: string, stale: readonly string[]) => boolean
): { readonly ok: boolean; readonly rebuilt: readonly string[] } => {
  if (
    process.env.LION_SKIP_AUTO_BUILD === "1" ||
    process.env.LION_AUTO_BUILD_DIST === "0" ||
    process.env[REEXEC_ENV_VAR] === "1" ||
    process.env.LION_DIST_REFRESHED === "1"
  ) {
    return { ok: true, rebuilt: [] };
  }
  const stale = findStaleBuiltPackages(repository);
  if (stale.length === 0) {
    return { ok: true, rebuilt: [] };
  }
  console.error(
    `[history] Rebuilding ${stale.length} stale workspace package(s) (${stale.join(", ")}) before evaluating the model...`
  );
  const ok =
    runBuild === undefined
      ? spawnSync("bun", [...buildFilteredTurboDirArgs(stale)], {
          cwd: repository,
          stdio: "inherit",
        }).status === 0
      : runBuild(repository, stale);
  return { ok, rebuilt: stale };
};

const cachedWriteOutcome = (
  fingerprint: string | undefined
): Outcome | undefined => {
  if (
    fingerprint === undefined ||
    !existsSync(join(REPOSITORY, RESEARCH, "model.json"))
  ) {
    return undefined;
  }
  const cached = readReportCache(REPOSITORY);
  if (
    cached === undefined ||
    cached.fingerprint !== fingerprint ||
    !cached.ok
  ) {
    return undefined;
  }
  const written = writePages(cached.pages, REPOSITORY);
  return {
    ok: true,
    text: [...written.map((page) => `wrote ${page}`), cached.writeText].join(
      "\n"
    ),
  };
};

const COMMANDS: Record<
  string,
  (args: readonly string[]) => Effect.Effect<Outcome, unknown>
> = {
  ask: ([argument]) =>
    argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : Effect.gen(function* () {
          const database = yield* savedModel(REPOSITORY);
          const value = yield* run(expressionOf(argument) as never, stdlib, {
            database,
          });
          return { ok: true, text: JSON.stringify(value, null, 2) };
        }),
  "at-risk": (args) =>
    withFreshDist(() => checkAtRiskProbes(REPOSITORY, parseAtRiskArgs(args))),
  check: () =>
    withFreshDist(() =>
      Effect.gen(function* () {
        const fingerprint = isHistoryCacheDisabled()
          ? undefined
          : historyFingerprint(REPOSITORY);
        const cached = cachedCheckOutcome(fingerprint);
        if (cached !== undefined) {
          return cached;
        }
        const built = yield* buildModel(REPOSITORY);
        const pages = yield* pagesOf(built.database, REPOSITORY);
        const report = yield* checkModel(built, REPOSITORY, undefined, pages);
        if (
          fingerprint !== undefined &&
          report.ok &&
          built.problems.length === 0
        ) {
          yield* warmShippedClaimsCache(built);
          const { checkText, writeText } = reportTextsOf(report);
          writeReportCache(REPOSITORY, {
            checkText,
            fingerprint,
            ok: true,
            pages,
            writeText,
          });
        }
        return { ok: report.ok, text: report.text };
      })
    ),
  "merge-probes": ([argument]) =>
    argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : Effect.sync(() => {
          const { added, updated } = mergeProbesFromRef(REPOSITORY, argument);
          return {
            ok: true,
            text: `Merged legacy probes from ${argument}: ${added} added, ${updated} updated into history/research/probes/*.json.`,
          };
        }),
  "new-note": (args) =>
    Effect.sync(() => {
      const parsed = parseNewNoteArgs(args);
      if (parsed === undefined) {
        return { ok: false, text: USAGE };
      }
      return writePlanScaffold(REPOSITORY, parsed);
    }),
  plan: ([argument]) =>
    argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : withFreshDist(() => checkPlan(REPOSITORY, argument)),
  unclaimed: ([argument]) =>
    Effect.sync(() => checkUnclaimedCommits(REPOSITORY, argument ?? "main")),
  write: () =>
    withFreshDist(() =>
      Effect.gen(function* () {
        const fingerprint = isHistoryCacheDisabled()
          ? undefined
          : historyFingerprint(REPOSITORY);
        const cached = cachedWriteOutcome(fingerprint);
        if (cached !== undefined) {
          return cached;
        }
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
        const report = yield* checkModel(built, REPOSITORY, pages);
        if (fingerprint !== undefined && report.ok) {
          yield* warmShippedClaimsCache(built);
          const { checkText, writeText } = reportTextsOf(report);
          writeReportCache(REPOSITORY, {
            checkText,
            fingerprint,
            ok: true,
            pages,
            writeText,
          });
        }
        return {
          ok: report.ok,
          text: [...written.map((page) => `wrote ${page}`), report.text].join(
            "\n"
          ),
        };
      })
    ),
};

/**
 * Returns an actionable error when a zero-argument command (`check`, `write`)
 * receives unexpected positional arguments (for example, when someone passes
 * `-- src/tests/foo.test.ts` to `bun run --cwd packages/history test`, which
 * forwards args after `&& bun run history.ts check`).
 */
export const unexpectedNoArgCommandError = (
  command: string,
  extraArgs: readonly string[]
): string | undefined => {
  if ((command === "check" || command === "write") && extraArgs.length > 0) {
    return `Unexpected argument(s) for "history ${command}": ${extraArgs.join(" ")}\nHint: to run a single test file, use: bunx vitest run <path>`;
  }
  return undefined;
};

const runCli = async (): Promise<void> => {
  const [command = "", ...args] = process.argv.slice(2);
  const extraError = unexpectedNoArgCommandError(command, args);
  const chosen = COMMANDS[command];
  if (extraError !== undefined) {
    console.error(extraError);
    process.exitCode = 1;
    return;
  }
  if (chosen === undefined) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  if (needsFreshDistForCommand(command)) {
    const fresh = ensureBuiltPackagesFresh(REPOSITORY);
    if (!fresh.ok) {
      console.error(
        `Failed to rebuild stale workspace package(s): ${fresh.rebuilt.join(", ")}`
      );
      process.exitCode = 1;
      return;
    }
    if (shouldReexecAfterAutoBuild(command, fresh.rebuilt)) {
      const reexec = spawnSync(
        "bun",
        ["run", import.meta.filename, ...process.argv.slice(2)],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            LION_DIST_REFRESHED: "1",
            [REEXEC_ENV_VAR]: "1",
          },
          stdio: "inherit",
        }
      );
      process.exitCode = reexec.status ?? 1;
      return;
    }
    const freshness = checkBuiltDistFreshness(REPOSITORY);
    if (!freshness.ok) {
      console.error(
        freshness.message ?? "Built dist/ is stale. Run: bun run build"
      );
      process.exitCode = 1;
      return;
    }
    distVerifiedThisRun = true;
  }
  const exit = await Effect.runPromiseExit(chosen(args));
  if (Exit.isSuccess(exit)) {
    (exit.value.ok ? console.log : console.error)(exit.value.text);
    process.exitCode = exit.value.ok ? 0 : 1;
  } else {
    const error = Cause.squash(exit.cause);
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  await runCli();
}
