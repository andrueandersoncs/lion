// Generated from specs/metrics/worker-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for Lion's parallel multi-agent worktree worker pool (bun run worker).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldUseSingleTaskFilter is false for comma-separated, repeated, or empty --task values (proved: true, proof/valid?: true)
 */

import { clampWorkerConcurrency, DEFAULT_WORKER_MODEL, resolveRunnerKind } from "./src/agent-runner.ts";
import { runSupervisedHotReloadLoop } from "./src/hot-reload.ts";
import { clampLeaseTtlMs } from "./src/queue-cli.ts";
import { readArguments } from "./src/report.ts";
import { DEFAULT_LEASE_TTL_MS } from "./src/work-queue.ts";
import { DEFAULT_WORKER_PRINT_TIMEOUT, normalizeIntegrityMode, runWorkerCli, type WorkerCliOptions } from "./src/worker-cli.ts";

export const KNOWN_WORKER_FLAGS: readonly string[] = ["auto-push", "drain-merge-queue", "help", "json", "no-auto-push", "no-default-validate", "no-drain-merge-queue", "no-hot-reload", "once", "rex", "strict-procedure", "watch"];

/** Returns true only when a single non-empty --task value without commas is provided; comma-separated or repeated --task flags clear taskFilter/taskId so multi-slot workers claim all taskIds. */
const shouldUseSingleTaskFilter = (rawTaskFlagCount: number, hasComma: boolean, trimmedLength: number): boolean =>
  (rawTaskFlagCount === 1) && !(hasComma) && (trimmedLength > 0);

const parseWorkerOptInt = (raw: string | undefined): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
};

/** Parses CLI flags and options for bun run worker with strict unknown-flag validation. */
export const parseWorkerArgs = (argv: readonly string[]): WorkerCliOptions => {
  const args = readArguments(argv, ["cmd", "concurrency", "effort", "integrity-mode", "match", "max-attempts", "max-idle", "max-repairs", "max-tasks", "max-turns", "max-verifier-rounds", "model", "poll", "prefix", "print-timeout", "regen-cmd", "run", "runner", "runner-bin", "scope", "store", "target", "task", "ttl", "validate-cmd", "verifier-model"]);
  const rawTasks = args.optionAll("task");
  const rawTask = args.option("task");
  const trimmedTask = ((rawTask ?? "")).trim();
  const singleTask = shouldUseSingleTaskFilter(rawTasks.length, trimmedTask.includes(","), trimmedTask.length) ? trimmedTask : undefined;
  const taskIds = ((rawTasks.flatMap(((s) => s.split(",")))).map(((s) => s.trim()))).filter(((s) => s.length > 0));
  return { "autoPush": !(args.flag("no-auto-push")), "concurrency": clampWorkerConcurrency((parseWorkerOptInt(args.option("concurrency")) ?? 2)), "customCmd": args.option("cmd"), "drainMergeQueue": !(args.flag("no-drain-merge-queue")), "effort": args.option("effort"), "help": args.flag("help"), "integrityMode": (args.option("integrity-mode") === undefined ? undefined : normalizeIntegrityMode(args.option("integrity-mode"))), "json": args.flag("json"), "matchPattern": args.option("match"), "maxAttempts": parseWorkerOptInt(args.option("max-attempts")), "maxIdlePolls": parseWorkerOptInt(args.option("max-idle")), "maxRepairs": parseWorkerOptInt(args.option("max-repairs")), "maxTasks": parseWorkerOptInt(args.option("max-tasks")), "maxTurns": parseWorkerOptInt(args.option("max-turns")), "maxVerifierRounds": parseWorkerOptInt(args.option("max-verifier-rounds")), "model": (args.option("model") ?? DEFAULT_WORKER_MODEL), "noDefaultValidate": args.flag("no-default-validate"), "noHotReload": args.flag("no-hot-reload"), "once": args.flag("once"), "pollMs": parseWorkerOptInt(args.option("poll")), "printTimeout": (args.option("print-timeout") ?? DEFAULT_WORKER_PRINT_TIMEOUT), "regenCmd": args.option("regen-cmd"), "rex": args.flag("rex"), "runFilter": args.option("run"), "runner": (args.option("runner") === undefined ? ("lion" as "lion") : resolveRunnerKind(args.option("runner"))), "runnerBin": args.option("runner-bin"), "scopes": args.optionAll("scope"), "storePath": args.option("store"), "strictProcedure": args.flag("strict-procedure"), "targetBranch": (args.option("target") ?? "main"), "taskFilter": singleTask, "taskId": singleTask, taskIds, "ttlMs": clampLeaseTtlMs((parseWorkerOptInt(args.option("ttl")) ?? DEFAULT_LEASE_TTL_MS)), "unknownFlags": args.unknownFlags(KNOWN_WORKER_FLAGS), "validateCmd": args.option("validate-cmd"), "verifierModel": args.option("verifier-model"), "watch": args.flag("watch"), "workerPrefix": args.option("prefix") };
};

if (import.meta.main) {
  ((async () => {
  const rawArgv = process.argv.slice(2);
  const parsed = parseWorkerArgs(rawArgv);
  const isChild = process.env.LION_WORKER_CHILD === "1";
  if (parsed.watch && !(parsed.noHotReload) && !(parsed.help) && (parsed.unknownFlags.length === 0) && !(isChild)) {
    {
      const code = await runSupervisedHotReloadLoop({ "argv": rawArgv, "childEnvKey": "LION_WORKER_CHILD", "entryScript": "worker.ts", "label": "worker" });
      process.exit(code);
    }
  } else {
    await runWorkerCli({ ...(parsed), "exitOnHotReload": parsed.watch && !(parsed.noHotReload) && isChild });
  }
}))();
}
