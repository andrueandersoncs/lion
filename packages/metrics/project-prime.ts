// Generated from specs/metrics/project-prime.lion.json by `bun run extract`. Do not edit by hand.
/**
 * One-shot Unified Project Database bootstrap CLI (bun run project:prime).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ProjectPrimeCliOptions, runProjectPrimeCli } from "./src/mcp-repo.ts";
import { readArguments } from "./src/report.ts";

export const KNOWN_PROJECT_PRIME_FLAGS: readonly string[] = ["ephemeral", "fast", "help", "json", "stats"];

export const parseProjectPrimeArgs = (argv: readonly string[]): ProjectPrimeCliOptions => {
  const args = readArguments(argv, ["files", "ossie-dir", "store", "slow-ms"]);
  const unknownFlags = args.unknownFlags(KNOWN_PROJECT_PRIME_FLAGS);
  const rawFiles = args.optionAll("files");
  const files: string[] = [];
  for (const entry of rawFiles) {
    for (const part of entry.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        files.push(trimmed);
      }
    }
  }
  for (const pos of args.rest) {
    files.push(pos);
  }
  return { "ephemeral": args.flag("ephemeral"), "fast": args.flag("fast"), files, "help": args.flag("help"), "json": args.flag("json"), "ossieDir": args.option("ossie-dir"), "slowThresholdMs": (args.option("slow-ms") === undefined ? undefined : Number(args.option("slow-ms"))), "stats": args.flag("stats"), "storePath": args.option("store"), unknownFlags };
};

if (import.meta.main) {
  ((async () => await runProjectPrimeCli(parseProjectPrimeArgs(process.argv.slice(2)))))();
}
