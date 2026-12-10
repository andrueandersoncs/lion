/**
 * The command line of the model of Lion's development. bun run history write build the model and write every page history/outputs.json names bun run history check build the model, and fail when a check finds something or a page is out of date bun run history plan <topic> evaluate a plan note's Lion assertions and probes to check completion bun run history new-note <topic> [--friction] scaffold a schema-valid plan note + starter probe (and optional friction ledger) bun run history at-risk [ref] evaluate existing probes reading files changed since <ref> (default HEAD) bun run history unclaimed [ref] list feat/fix commits in <ref>..HEAD (default main) lacking a history claim bun run history merge-probes <ref> fold legacy probes.json from <ref> into probes/*.json bun run history ask <lion> evaluate a Lion expression, or a file holding one, against the model, with the probe functions `repo/*` and the history functions `repo/at` (a program at a commit) and `repo/since` (since when a program has given what it gives now)
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Cause, Effect, Exit } from "effect";
import { buildFilteredTurboDirArgs } from "../metrics/src/dist-freshness.ts";
import { shouldCollectQueryStats } from "../metrics/src/profiler-autofix-kernel.ts";
import {
  extractQueryStatsFromResult,
  injectStatsOptionIntoQueryForm,
  summarizeQueryStatsReport,
} from "../metrics/src/query-stats-diagnostics.ts";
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
import { askEnvironment } from "./src/time-travel.ts";

interface Outcome {
  readonly ok: boolean;
  readonly text: string;
}

const USAGE =
  "Usage: bun run history write | check | plan <topic or file> | new-note <topic> [--area <area>] [--behavior <word>] [--title <title>] [--friction] | at-risk [--staged | ref] | unclaimed [ref] | merge-probes <ref> | ask [--stats] <expression or file>";

let distVerifiedThisRun = false;

export const EVALUATOR_COMMANDS: ReadonlySet<string> = new Set([
  "ask",
  "at-risk",
  "check",
  "plan",
  "write",
]);

export const REEXEC_ENV_VAR = "LION_HISTORY_REEXECED";

export const shouldCheckDistFreshnessInCommand = (
  env: NodeJS.ProcessEnv = process.env
): boolean =>
  env.LION_DIST_REFRESHED !== "1" &&
  env[REEXEC_ENV_VAR] !== "1" &&
  env.LION_ALLOW_STALE_DIST !== "1";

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
    return writeQueryCache(REPOSITORY, entries);
  });

export const needsFreshDistForCommand = (command: string): boolean =>
  EVALUATOR_COMMANDS.has(command);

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
  const cached = readReportCache(REPOSITORY, undefined, fingerprint);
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
  const cached = readReportCache(REPOSITORY, undefined, fingerprint);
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
  const __d7 = process.argv.slice(2);
  const command = __d7[0] ?? "";
  const args = __d7.slice(1);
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

const COMMANDS: Record<
  string,
  (args: readonly string[]) => Effect.Effect<Outcome, unknown>
> = {
  ask: (__p0) => {
    const statsFlag = shouldCollectQueryStats(__p0.includes("--stats"));
    const argument = __p0.find((tok) => tok !== "--stats");
    return argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : Effect.gen(function* () {
          const database = yield* savedModel(REPOSITORY);
          const rawExpr = expressionOf(argument);
          const execExpr = statsFlag
            ? injectStatsOptionIntoQueryForm(rawExpr)
            : rawExpr;
          const value = yield* run(
            execExpr as never,
            askEnvironment(REPOSITORY) as never,
            { database }
          );
          const report = statsFlag
            ? extractQueryStatsFromResult(value)
            : undefined;
          const output =
            report === undefined
              ? value
              : {
                  ...(value as Record<string, unknown>),
                  diagnostic: summarizeQueryStatsReport(
                    "history:ask",
                    report,
                    25
                  ),
                };
          return { ok: true, text: JSON.stringify(output, null, 2) };
        });
  },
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
          const __d1 = reportTextsOf(report);
          const checkText = __d1.checkText;
          const writeText = __d1.writeText;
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
  "merge-probes": (__p0) => {
    const argument = __p0[0];
    return argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : Effect.sync(() => {
          const __d2 = mergeProbesFromRef(REPOSITORY, argument);
          const added = __d2.added;
          const updated = __d2.updated;
          return {
            ok: true,
            text: `Merged legacy probes from ${argument}: ${added} added, ${updated} updated into history/research/probes/*.json.`,
          };
        });
  },
  "new-note": (args) =>
    Effect.sync(() => {
      const parsed = parseNewNoteArgs(args);
      if (parsed === undefined) {
        return { ok: false, text: USAGE };
      }
      return writePlanScaffold(REPOSITORY, parsed);
    }),
  plan: (__p0) => {
    const argument = __p0[0];
    return argument === undefined
      ? Effect.succeed({ ok: false, text: USAGE })
      : withFreshDist(() => checkPlan(REPOSITORY, argument));
  },
  unclaimed: (__p0) => {
    const argument = __p0[0];
    return Effect.sync(() =>
      checkUnclaimedCommits(REPOSITORY, argument ?? "main")
    );
  },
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
          const __d5 = yield* checkModel(built, REPOSITORY, {});
          const text = __d5.text;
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
          const __d6 = reportTextsOf(report);
          const checkText = __d6.checkText;
          const writeText = __d6.writeText;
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

if (import.meta.main) {
  await runCli();
}
