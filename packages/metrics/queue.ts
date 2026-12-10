/**
 * CLI entrypoint for live multi-agent work queue (bun run queue).
 */

import { type QueueCliOptions, runQueueCli } from "./src/queue-cli.ts";
import { parseOptionalNum, readArguments } from "./src/report.ts";

export const KNOWN_QUEUE_FLAGS: readonly string[] = [
  "expedite",
  "help",
  "json",
  "next",
];

/** Parses bun run queue arguments with strict unknown-flag detection. */
export const parseQueueArgs = (argv: readonly string[]): QueueCliOptions => {
  const args = readArguments(argv, [
    "agent",
    "base",
    "blocked-by",
    "branch",
    "by",
    "category",
    "epoch",
    "goal",
    "head",
    "interval",
    "iterations",
    "mag",
    "now",
    "origin-kind",
    "origin-ref",
    "rationale",
    "reason",
    "scope",
    "since-tx",
    "source",
    "store",
    "summary",
    "title",
    "ttl",
    "turn",
    "tx",
  ]);
  const blockedBy: string[] = [];
  for (const entry of args.optionAll("blocked-by")) {
    for (const part of entry.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        blockedBy.push(trimmed);
      }
    }
  }
  const rawMag = args.option("mag") ?? "S";
  const magnitude =
    rawMag === "XS" ||
    rawMag === "S" ||
    rawMag === "M" ||
    rawMag === "L" ||
    rawMag === "P-N"
      ? (rawMag as "XS" | "S" | "M" | "L" | "P-N")
      : ("S" as "XS" | "S" | "M" | "L" | "P-N");
  const rawSource = args.option("source") ?? "agent";
  return {
    agentId: args.option("agent"),
    baseSha: args.option("base"),
    blockedBy,
    branch: args.option("branch"),
    category: args.option("category"),
    command: args.rest[0] ?? "",
    epoch: parseOptionalNum(args.option("epoch")),
    expedite: args.flag("expedite"),
    headSha: args.option("head"),
    help: args.flag("help"),
    intervalMs: parseOptionalNum(args.option("interval")),
    iterations: parseOptionalNum(args.option("iterations")),
    json: args.flag("json"),
    magnitude,
    next: args.flag("next"),
    nowMs: parseOptionalNum(args.option("now")),
    enqueuedBy: args.option("by"),
    goalId: args.option("goal"),
    originKind: args.option("origin-kind"),
    originRef: args.option("origin-ref"),
    rationale: args.option("rationale"),
    reason: args.option("reason"),
    scopes: args.optionAll("scope"),
    sinceTx: parseOptionalNum(args.option("since-tx") ?? args.option("tx")),
    source:
      rawSource === "human"
        ? ("human" as "agent" | "human")
        : ("agent" as "agent" | "human"),
    storePath: args.option("store"),
    summary: args.option("summary"),
    targetId: args.rest[1],
    title: args.option("title"),
    ttlMs: parseOptionalNum(args.option("ttl")),
    turn: parseOptionalNum(args.option("turn")) ?? 1,
    unknownFlags: args.unknownFlags(KNOWN_QUEUE_FLAGS),
  };
};

if (import.meta.main) {
  (async () => await runQueueCli(parseQueueArgs(process.argv.slice(2))))();
}
