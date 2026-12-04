// Generated from specs/metrics/proc-eval.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for magnitude-stratified agent procedure evaluation (bun run proc-eval).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ProcEvalCliOptions, runProcedureEvalCli } from "./src/proc-eval.ts";
import { readArguments } from "./src/report.ts";

export const KNOWN_PROC_EVAL_FLAGS: readonly string[] = ["help", "json"];

/** Parses CLI flags and options for bun run proc-eval with strict unknown-flag detection. */
export const parseProcEvalArgs = (argv: readonly string[]): ProcEvalCliOptions => {
  const args = readArguments(argv, ["baseline", "record-db", "suite", "traces", "version"]);
  return { "baselinePath": args.option("baseline"), "help": args.flag("help"), "json": args.flag("json"), "procedureVersion": (args.option("version") ?? "db-first-v1"), "recordDbPath": args.option("record-db"), "suitePath": args.option("suite"), "tracesPath": args.option("traces"), "unknownFlags": args.unknownFlags(KNOWN_PROC_EVAL_FLAGS) };
};

if (import.meta.main) {
  ((async () => await runProcedureEvalCli(parseProcEvalArgs(process.argv.slice(2)))))();
}
