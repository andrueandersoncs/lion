/**
 * CLI entrypoint for magnitude-stratified agent procedure evaluation and GEPA hill-climbing (bun run proc-eval).
 */

import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_PRINT_TIMEOUT,
  resolveRunnerKind,
} from "./src/agent-runner.ts";
import { runGepaProcedureStep } from "./src/gepa-procedure.ts";
import {
  type ProcEvalCliOptions,
  runProcedureEvalCli,
} from "./src/proc-eval.ts";
import {
  parseOptionalNum as parseOptNum,
  readArguments,
} from "./src/report.ts";

export const KNOWN_PROC_EVAL_FLAGS: readonly string[] = [
  "agents",
  "compare-baseline",
  "compare-v1",
  "compare-v2",
  "from-db",
  "gepa-step",
  "help",
  "json",
  "rex",
  "shared",
];

/** Parses CLI flags and options for bun run proc-eval with strict unknown-flag detection. */
export const parseProcEvalArgs = (
  argv: readonly string[]
): ProcEvalCliOptions => {
  const args = readArguments(argv, [
    "baseline",
    "budget",
    "cmd",
    "concurrency",
    "max-turns",
    "model",
    "out",
    "print-timeout",
    "record-db",
    "rounds",
    "runner",
    "runner-bin",
    "suite",
    "task-budget",
    "tasks",
    "traces",
    "version",
    "yardstick-category",
  ]);
  return {
    agents: args.flag("agents"),
    baselinePath: args.option("baseline"),
    budgetUsd: parseOptNum(args.option("budget")),
    compareBaseline: args.flag("compare-baseline"),
    compareV1: args.flag("compare-v1"),
    compareV2: args.flag("compare-v2"),
    concurrency: parseOptNum(args.option("concurrency")),
    customCmd: args.option("cmd"),
    fromDb: args.flag("from-db"),
    gepaStep: args.flag("gepa-step"),
    help: args.flag("help"),
    json: args.flag("json"),
    maxTurns: parseOptNum(args.option("max-turns")),
    model: args.option("model") ?? DEFAULT_AGENT_MODEL,
    outDir: args.option("out"),
    printTimeout: args.option("print-timeout") ?? DEFAULT_PRINT_TIMEOUT,
    procedureVersion: args.option("version") ?? "db-first-v3",
    recordDbPath: args.option("record-db"),
    rex: args.flag("rex"),
    rounds: parseOptNum(args.option("rounds")),
    runGepaProcedureStep,
    runner: resolveRunnerKind(args.option("runner")),
    runnerBin: args.option("runner-bin"),
    shared: args.flag("shared"),
    suitePath: args.option("suite"),
    taskBudgetUsd: parseOptNum(args.option("task-budget")),
    taskIds:
      args.option("tasks") === undefined
        ? undefined
        : (args.option("tasks") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.length > 0),
    tracesPath: args.option("traces"),
    unknownFlags: args.unknownFlags(KNOWN_PROC_EVAL_FLAGS),
    yardstickCategory: args.option("yardstick-category"),
  };
};

if (import.meta.main) {
  (async () =>
    await runProcedureEvalCli(parseProcEvalArgs(process.argv.slice(2))))();
}
