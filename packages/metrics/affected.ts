// Generated from specs/metrics/affected-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for bun run affected.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type AffectedCliOptions, runAffectedCli } from "./src/affected-cli.ts";
import { readArguments } from "./src/report.ts";
import { recordIterationTimingSafe } from "./src/iteration-speed-telemetry.ts";

export const KNOWN_AFFECTED_FLAGS: readonly string[] = ["changed", "changed-packages", "check", "map", "no-cache", "resume", "run", "spine", "status", "stragglers", "unmapped", "untraced"];

export const parseAffectedArgs = (argv: readonly string[]): AffectedCliOptions => {
  const args = readArguments(argv, ["against", "only", "replay"]);
  const onlyValues = args.optionAll("only");
  const hasOnly = onlyValues.length > 0;
  const only = hasOnly ? ([...(onlyValues), ...(args.rest)]).join(",") : undefined;
  const unexpectedArgs = hasOnly ? ([] as readonly string[]) : args.rest;
  const unknownFlags = args.unknownFlags(KNOWN_AFFECTED_FLAGS);
  return { "against": args.option("against"), "changed": args.flag("changed"), "changedPackages": args.flag("changed-packages"), "check": args.flag("check"), "map": args.flag("map"), "noCache": args.flag("no-cache"), only, "replay": args.option("replay"), "resume": args.flag("resume"), "run": args.flag("run"), "spine": args.flag("spine"), "status": args.flag("status"), "stragglers": args.flag("stragglers"), unexpectedArgs, unknownFlags, "unmapped": args.flag("unmapped"), "untraced": args.flag("untraced") };
};

if (import.meta.main) {
  ((async () => {
  const affT0 = Date.now();
  await runAffectedCli(parseAffectedArgs(process.argv.slice(2)));
  return recordIterationTimingSafe({ "detail": "bun run affected", "durationMs": (Date.now() - affT0), "loopKind": "inner_loop", "ok": ((process.exitCode ?? 0) === 0), "phase": "affected", "source": "affected-cli" });
}))();
}
