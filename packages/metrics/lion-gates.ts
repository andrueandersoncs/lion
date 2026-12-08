// Generated from specs/metrics/lion-gates-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for `bun run packages/metrics/lion-gates.ts` running canonical lion fmt --check, lion check, and lion verify with native Lion quantity/* timing metrics and structured --json output.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { runAllLionCliGates } from "./src/lion-cli-gates.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const USAGE: string = "Usage: bun run packages/metrics/lion-gates.ts [--fmt] [--check] [--verify] [--json] [--help]\n\nRuns canonical Lion fmt --check ratchet, full static lion check (lint), and lion verify across repo Lion models with native quantity/* timing metrics.";

/** Parses CLI flags and runs canonical Lion CLI gates, returning process exit code. */
export const runLionGatesCli = async (argv?: readonly string[]): Promise<number> => {
  const effectiveArgv = argv ?? process.argv.slice(2);
  const args = readArguments(effectiveArgv, []);
  assertKnownFlags("lion-gates", args, ["fmt", "check", "verify", "json", "help"]);
  if (args.flag("help")) {
    {
      console.log(USAGE);
      return 0;
    }
  }
  const summary = await runAllLionCliGates(REPOSITORY, { "check": args.flag("check"), "fmt": args.flag("fmt"), "verify": args.flag("verify") });
  if (args.flag("json")) {
    {
      console.log(JSON.stringify(summary, null, 2));
      return summary.ok ? 0 : 1;
    }
  }
  console.log(`${summary.ok ? "✓ Lion CLI gates passed" : "✗ Lion CLI gates failed"} (fmt=${summary.fmtFiles}, check=${summary.checkedFiles}, verify=${summary.verifiedFiles}, ${summary.quantity.msPerFile} ms/file, ${summary.quantity.filesPerSecond} files/s, budgetRatio=${summary.quantity.budgetRatio})`);
  for (const issue of summary.issues) {
    console.error(`  [${issue.gate}] ${issue.file}: ${issue.detail}`);
  }
  return summary.ok ? 0 : 1;
};

if (((process.argv[1] ?? "")).endsWith("lion-gates.ts")) {
  ((async () => {
  const code = await runLionGatesCli();
  if (code !== 0) {
    process.exitCode = code;
  }
}))();
}
