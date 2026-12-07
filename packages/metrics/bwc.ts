// Generated from specs/metrics/bwc-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI runner for cross-version wire/Prolly BWC replay matrix and declarative api_spec/v1/ lifecycle verification with cooperative --max-ms interrupts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { formatApiSpecReport, verifyApiSpec } from "./src/api-spec-verifier.ts";
import { formatBwcMatrixReport, runBwcMatrix } from "./src/bwc-matrix.ts";
import { isValidMaxMsBudget } from "./src/paired-bench-kernel.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";

const parseOptionalPositiveInt = (raw: string | undefined, flagName: string): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number(raw);
  if (!(Number.isInteger(parsed)) || !(isValidMaxMsBudget(parsed))) {
    throw new Error(`--${flagName} must be a positive integer.`);
  }
  return parsed;
};

export const runBwcCli = async (argv: readonly string[]): Promise<number> => {
  const args = readArguments(argv, ["max-ms"]);
  assertKnownFlags("bwc", args, ["json", "no-api-spec"]);
  const asJson = args.flag("json");
  const skipApiSpec = args.flag("no-api-spec");
  const maxMs = parseOptionalPositiveInt(args.option("max-ms"), "max-ms");
  const bwcReport = await Effect.runPromise(runBwcMatrix({ maxMs }));
  const apiReport = skipApiSpec ? undefined : (await verifyApiSpec({  }));
  const ok = bwcReport.ok && ((apiReport === undefined) || apiReport.ok);
  if (asJson) {
    console.log(JSON.stringify({ "apiSpec": apiReport, "bwc": bwcReport, ok }, null, 2));
  } else {
    {
      console.log(formatBwcMatrixReport(bwcReport));
      if (apiReport !== undefined) {
        console.log(formatApiSpecReport(apiReport));
      }
    }
  }
  return ok ? 0 : 1;
};

if (process.argv[1] === import.meta.filename) {
  {
    const code = await runBwcCli(process.argv.slice(2));
    process.exitCode = code;
  }
}
