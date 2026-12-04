// Generated from specs/metrics/proc-eval.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for magnitude-stratified agent procedure evaluation and GEPA hill-climbing (bun run proc-eval).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { runGepaProcedureStep } from "./src/gepa-procedure.ts";
import { type ProcEvalCliOptions, runProcedureEvalCli } from "./src/proc-eval.ts";
import { readArguments } from "./src/report.ts";

export const KNOWN_PROC_EVAL_FLAGS: readonly string[] = ["agents", "compare-baseline", "gepa-step", "help", "json", "shared"];

const parseOptNum = (raw: string | undefined): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};

/** Parses CLI flags and options for bun run proc-eval with strict unknown-flag detection. */
export const parseProcEvalArgs = (argv: readonly string[]): ProcEvalCliOptions => {
  const args = readArguments(argv, ["baseline", "budget", "max-turns", "model", "out", "record-db", "suite", "task-budget", "traces", "version"]);
  return { "agents": args.flag("agents"), "baselinePath": args.option("baseline"), "budgetUsd": parseOptNum(args.option("budget")), "compareBaseline": args.flag("compare-baseline"), "gepaStep": args.flag("gepa-step"), "help": args.flag("help"), "json": args.flag("json"), "maxTurns": parseOptNum(args.option("max-turns")), "model": args.option("model"), "outDir": args.option("out"), "procedureVersion": (args.option("version") ?? "db-first-v1"), "recordDbPath": args.option("record-db"), runGepaProcedureStep, "shared": args.flag("shared"), "suitePath": args.option("suite"), "taskBudgetUsd": parseOptNum(args.option("task-budget")), "tracesPath": args.option("traces"), "unknownFlags": args.unknownFlags(KNOWN_PROC_EVAL_FLAGS) };
};

if (import.meta.main) {
  ((async () => await runProcedureEvalCli(parseProcEvalArgs(process.argv.slice(2)))))();
}
