// Says which checks a change can reach, from a map of what each test file
// reached when it last ran, and runs them.
//
//   bun run affected --map           run every package's tests once, traced,
//                                    and write out/reach/map.json + shared map
//   bun run affected --map --resume  reuse passing per-package trace checkpoints
//                                    for the same HEAD commit
//   bun run affected --map --changed incrementally re-trace only test files
//                                    affected by changes since the map's commit
//                                    (or --against <ref>) and merge into the map
//   bun run affected --map --only f  re-trace only comma-separated test files
//                                    and merge into the map without advancing
//                                    its base commit
//   bun run affected --map --unmapped trace only disk test files missing from
//                                    the map and merge without advancing commit
//   bun run affected --map --untraced trace only test files present on disk
//                                    that are missing from the reach map and
//                                    union-merge them into the shared map
//   bun run affected --status        show local and shared reach map status,
//                                    unmapped disk tests, and straggler summary
//   bun run affected --stragglers    list slow / high-share test stragglers and
//                                    unmapped tests from the active reach map
//   bun run affected                 the test files and mutations the working
//                                    tree's changes since HEAD can reach, and
//                                    the rules of the project record they
//                                    put at risk
//   bun run affected --against main  the same for the changes since a commit
//   bun run affected --spine         query the reach map via out-of-core
//                                    LsmSpine semi-join pushdown (0 hydration;
//                                    rebuilds lazily if stale vs map.json)
//   bun run affected --run           run the picked test files and checks
//                                    (reusing passing clean-tree telemetry; pass
//                                    --no-cache to force fresh execution)
//   bun run affected --check         each listed mutation as a change: is every
//                                    test it names picked for it?
//   bun run affected --replay 30     the last 30 commits: what picking would
//                                    have run, beside everything
import { type AffectedCliOptions, runAffectedCli } from "./src/affected-cli.ts";
import { readArguments } from "./src/report.ts";

/** Parses CLI argv into structured options for `runAffectedCli`. */
export const parseAffectedArgs = (
  argv: readonly string[]
): AffectedCliOptions => {
  const args = readArguments(argv, ["against", "only", "replay"]);
  return {
    against: args.option("against"),
    changed: args.flag("changed"),
    check: args.flag("check"),
    map: args.flag("map"),
    noCache: args.flag("no-cache"),
    only: args.option("only"),
    replay: args.option("replay"),
    resume: args.flag("resume"),
    run: args.flag("run"),
    spine: args.flag("spine"),
    status: args.flag("status"),
    stragglers: args.flag("stragglers"),
    unmapped: args.flag("unmapped"),
    untraced: args.flag("untraced"),
  };
};

if (import.meta.main) {
  await runAffectedCli(parseAffectedArgs(process.argv.slice(2)));
}
