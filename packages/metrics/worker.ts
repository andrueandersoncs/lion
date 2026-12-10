/**
 * CLI entrypoint for Lion's parallel multi-agent worktree worker pool (bun run worker).
 */

import {
  clampWorkerConcurrency,
  DEFAULT_WORKER_MODEL,
  MAX_WORKER_CONCURRENCY,
  resolveRunnerKind,
} from "./src/agent-runner.ts";
import { runSupervisedHotReloadLoop } from "./src/hot-reload.ts";
import { clampLeaseTtlMs } from "./src/queue-cli.ts";
import { readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";
import { DEFAULT_LEASE_TTL_MS } from "./src/work-queue.ts";
import {
  DEFAULT_WORKER_PRINT_TIMEOUT,
  normalizeIntegrityMode,
  runWorkerCli,
  type WorkerCliOptions,
} from "./src/worker-cli.ts";

export const KNOWN_WORKER_FLAGS: readonly string[] = [
  "auto-push",
  "drain-merge-queue",
  "help",
  "json",
  "no-auto-push",
  "no-default-validate",
  "no-drain-merge-queue",
  "no-hot-reload",
  "once",
  "rex",
  "slot-child",
  "strict-procedure",
  "watch",
];

const parseWorkerOptInt = (raw: string | undefined): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
};

/** Parses CLI flags and options for bun run worker with strict unknown-flag validation. */
export const parseWorkerArgs = (argv: readonly string[]): WorkerCliOptions => {
  const args = readArguments(argv, [
    "cmd",
    "concurrency",
    "effort",
    "integrity-mode",
    "max-idle",
    "max-repairs",
    "max-tasks",
    "max-turns",
    "max-verifier-rounds",
    "model",
    "poll",
    "prefix",
    "print-timeout",
    "regen-cmd",
    "runner",
    "runner-bin",
    "scope",
    "store",
    "target",
    "ttl",
    "validate-cmd",
    "verifier-model",
    "repo",
  ]);
  return {
    autoPush: !args.flag("no-auto-push"),
    concurrency: clampWorkerConcurrency(
      parseWorkerOptInt(args.option("concurrency")) ?? MAX_WORKER_CONCURRENCY
    ),
    customCmd: args.option("cmd"),
    drainMergeQueue: !args.flag("no-drain-merge-queue"),
    effort: args.option("effort"),
    help: args.flag("help"),
    integrityMode:
      args.option("integrity-mode") === undefined
        ? undefined
        : normalizeIntegrityMode(args.option("integrity-mode")),
    json: args.flag("json"),
    maxIdlePolls: parseWorkerOptInt(args.option("max-idle")),
    maxRepairs: parseWorkerOptInt(args.option("max-repairs")),
    maxTasks: parseWorkerOptInt(args.option("max-tasks")),
    maxTurns: parseWorkerOptInt(args.option("max-turns")),
    maxVerifierRounds: parseWorkerOptInt(args.option("max-verifier-rounds")),
    model: args.option("model") ?? DEFAULT_WORKER_MODEL,
    noDefaultValidate: args.flag("no-default-validate"),
    noHotReload: args.flag("no-hot-reload"),
    once: args.flag("once"),
    pollMs: parseWorkerOptInt(args.option("poll")),
    printTimeout: args.option("print-timeout") ?? DEFAULT_WORKER_PRINT_TIMEOUT,
    regenCmd: args.option("regen-cmd"),
    rex: args.flag("rex"),
    runner: resolveRunnerKind(args.option("runner") ?? "lion"),
    runnerBin: args.option("runner-bin"),
    scopes: args.optionAll("scope"),
    storePath: args.option("store"),
    strictProcedure: args.flag("strict-procedure"),
    targetBranch: args.option("target") ?? "main",
    ttlMs: clampLeaseTtlMs(
      parseWorkerOptInt(args.option("ttl")) ?? DEFAULT_LEASE_TTL_MS
    ),
    unknownFlags: args.unknownFlags(KNOWN_WORKER_FLAGS),
    validateCmd: args.option("validate-cmd"),
    verifierModel: args.option("verifier-model"),
    watch: args.flag("watch"),
    workerPrefix: args.option("prefix"),
    slotChild: args.flag("slot-child"),
    repoRoot: args.option("repo"),
  };
};

if (import.meta.main) {
  (async () => {
    const rawArgv = process.argv.slice(2);
    const parsed = parseWorkerArgs(rawArgv);
    const isChild = process.env.LION_WORKER_CHILD === "1";
    if (
      parsed.watch &&
      !parsed.noHotReload &&
      !parsed.help &&
      parsed.unknownFlags.length === 0 &&
      !isChild
    ) {
      const code = await runSupervisedHotReloadLoop({
        argv: rawArgv,
        childEnvKey: "LION_WORKER_CHILD",
        entryScript: "packages/metrics/worker.ts",
        label: "worker",
        repoRoot: REPOSITORY,
      });
      process.exit(code);
    } else {
      await runWorkerCli({
        ...parsed,
        exitOnHotReload: parsed.watch && !parsed.noHotReload && isChild,
      });
    }
  })();
}
