/**
 * CLI entrypoint for live and dry-run multi-seed JAZ agent evaluation (bun run jaz-eval).
 */

import { type JazEvalCliOptions, runJazEvalCli } from "./src/jaz-eval-cli.ts";
import { readArguments } from "./src/report.ts";

export const KNOWN_JAZ_EVAL_FLAGS: readonly string[] = [
  "dry-run",
  "help",
  "json",
  "no-stage-proposals",
  "stage-proposals",
];

export const KNOWN_JAZ_EVAL_OPTIONS: readonly string[] = [
  "budget",
  "model",
  "out",
  "provider",
  "rounds",
  "seed",
  "suite",
  "tasks",
  "store",
];

const parsePositiveNum = (
  raw: string | undefined,
  fallback: number
): number => {
  if (raw === undefined) {
    return fallback;
  }
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    return n;
  }
  return fallback;
};

/** Parses bun run jaz-eval CLI arguments with strict unknown-flag validation. */
export const parseJazEvalArgs = (
  argv: readonly string[]
): JazEvalCliOptions => {
  const args = readArguments(argv, KNOWN_JAZ_EVAL_OPTIONS);
  const dryRun = args.flag("dry-run");
  const rawProvider = args.option("provider");
  const provider = (
    dryRun
      ? "dry-run"
      : rawProvider === "agy"
        ? "agy"
        : rawProvider === "subq"
          ? "subq"
          : rawProvider === "fireworks"
            ? "fireworks"
            : rawProvider === "dry-run"
              ? "dry-run"
              : "agy"
  ) as "agy" | "dry-run" | "fireworks" | "subq";
  const rawSuite = args.option("suite");
  const suite = (
    rawSuite === "far-recall"
      ? "far-recall"
      : rawSuite === "meta-optimize"
        ? "meta-optimize"
        : rawSuite === "trace-memory"
          ? "trace-memory"
          : "all"
  ) as "all" | "far-recall" | "meta-optimize" | "trace-memory";
  const outPath = args.option("out");
  const storePath = args.option("store");
  return {
    budgetUsd: parsePositiveNum(args.option("budget"), 10),
    dryRun: dryRun || provider === "dry-run",
    help: args.flag("help"),
    json: args.flag("json"),
    model: args.option("model") ?? "gemini-4-neon-medium",
    ...(outPath === undefined ? {} : { outPath }),
    provider,
    rounds: Math.floor(parsePositiveNum(args.option("rounds"), 3)),
    seed: Math.floor(parsePositiveNum(args.option("seed"), 20_261_204)),
    suite,
    tasks: Math.floor(parsePositiveNum(args.option("tasks"), 6)),
    unknownFlags: args.unknownFlags(KNOWN_JAZ_EVAL_FLAGS),
    stageProposals:
      args.flag("stage-proposals") ||
      (!dryRun && provider !== "dry-run" && !args.flag("no-stage-proposals")),
    ...(storePath === undefined ? {} : { storePath }),
  };
};

if (import.meta.main) {
  (async () => await runJazEvalCli(parseJazEvalArgs(process.argv.slice(2))))();
}
