/**
 * CLI entrypoint for bun run quality (6-cell literal and conceptual redundancy, consistency, and cohesion measurement with formal Lion proof).
 */

import { type QualityCliOptions, runQualityCli } from "./src/quality.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";

const KNOWN_QUALITY_FLAGS: readonly string[] = ["json", "no-proof"];

/** Parses and validates CLI flags for bun run quality. */
export const parseQualityArgs = (
  argv: readonly string[]
): QualityCliOptions => {
  const args = readArguments(argv, ["attest", "top"]);
  assertKnownFlags("quality", args, KNOWN_QUALITY_FLAGS);
  const rawTop = args.option("top");
  const parsedTop = rawTop === undefined ? 5 : Number(rawTop);
  const top = Number.isInteger(parsedTop) && parsedTop > 0 ? parsedTop : 5;
  return {
    attestDir: args.option("attest"),
    json: args.flag("json"),
    proof: !args.flag("no-proof"),
    top,
  };
};

if (import.meta.main) {
  (async () => await runQualityCli(parseQualityArgs(process.argv.slice(2))))();
}
