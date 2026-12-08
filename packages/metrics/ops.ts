// Generated from specs/metrics/ops-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for Lion Mission Control (bun run ops) — loopback HTTP+SSE control plane visualizing and managing workers, researchers, and queued items.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { openInRexBrowser, shouldEnableRexSupervision } from "@lionlang/rex";
import { runSupervisedHotReloadLoop } from "./src/hot-reload.ts";
import { clampAutoWorkerCount, clampOpsPort, MAX_AUTO_WORKER_CONCURRENCY } from "./src/ops-kernel.ts";
import { startOpsServer } from "./src/ops-server.ts";
import { collectOpsSnapshot } from "./src/ops-snapshot.ts";
import { readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

export interface OpsCliOptions {
  readonly autoWorkers: number;
  readonly autonomy: boolean;
  readonly help: boolean;
  readonly host: string;
  readonly includeRoadmap: boolean;
  readonly json: boolean;
  readonly noAutoDrain: boolean;
  readonly noAutoLand: boolean;
  readonly noAutoPush: boolean;
  readonly noHotReload: boolean;
  readonly noResearch: boolean;
  readonly onceSnapshot: boolean;
  readonly port: number;
  readonly researchIntervalMin: number;
  readonly rex: boolean;
  readonly storePath: string | undefined;
  readonly unknownFlags: readonly string[];
}

export const KNOWN_OPS_FLAGS: readonly string[] = ["autonomy", "help", "json", "no-auto-drain", "no-auto-land", "no-auto-push", "no-hot-reload", "no-research", "no-roadmap", "once-snapshot", "rex", "with-roadmap"];

const OPS_CLI_USAGE: string = "Usage: bun run ops [options]\n\nFull 24/7 autonomy (max-parallelism Lion Agent auto-drain workers with no timeout, auto-land/push merges, scheduled research, and roadmap) is ON by default.\n\nOptions:\n  --port <n>               Loopback HTTP port (1024..65535, default: 3040)\n  --host <addr>            Loopback bind address (127.0.0.1 | localhost | ::1, default: 127.0.0.1)\n  --store <path>           Override shared SQLite WAL path\n  --auto-workers <n>       Set auto-drain generic FIFO worker concurrency target (1..16, default: 16 max parallelism)\n  --research-interval <m>  Schedule charter-guarded autonomous research every M minutes (default: 60; 0 disables)\n  --no-auto-drain          Disable automatic background worker waves on boot (toggleable in UI)\n  --no-auto-land           Disable automatic speculative merge-queue landing on boot\n  --no-auto-push           Disable automatic git push after merge-queue landings on boot\n  --no-research            Disable scheduled autonomous research on boot\n  --no-roadmap             Skip preloading the open research roadmap on startup\n  --no-hot-reload          Disable zero-downtime self-updating supervisor wrapper\n  --rex                    Enable Superlogical Rex OSC 7501 supervision and open dashboard in Rex browser\n  --once-snapshot          Print one live OpsSnapshot JSON and exit without starting HTTP server\n  --json                   Emit structured JSON output\n  --help                   Show this help message\n";

/** Parses CLI arguments for bun run ops with strict unknown-flag validation. */
export const parseOpsArgs = (argv: readonly string[]): OpsCliOptions => {
  const args = readArguments(argv, ["auto-workers", "host", "port", "research-interval", "store"]);
  const noAutoDrain = args.flag("no-auto-drain");
  const noAutoLand = args.flag("no-auto-land");
  const noAutoPush = args.flag("no-auto-push");
  const noResearch = args.flag("no-research");
  const noRoadmap = args.flag("no-roadmap");
  const autonomy = args.flag("autonomy") || (!(noAutoDrain) && !(noAutoLand));
  const rawPort = args.option("port");
  const parsedPort = rawPort !== undefined ? Number(rawPort) : 3040;
  const rawAutoWorkers = args.option("auto-workers");
  const parsedAutoWorkers = rawAutoWorkers !== undefined ? Number(rawAutoWorkers) : (noAutoDrain ? 0 : MAX_AUTO_WORKER_CONCURRENCY);
  const rawResearchIv = args.option("research-interval");
  const parsedResearchIv = noResearch ? 0 : (rawResearchIv !== undefined ? Number(rawResearchIv) : 60);
  return { "autoWorkers": clampAutoWorkerCount((Number.isFinite(parsedAutoWorkers) ? Math.floor(parsedAutoWorkers) : 0)), autonomy, "help": args.flag("help"), "host": (args.option("host") ?? "127.0.0.1"), "includeRoadmap": (!(noRoadmap) && (args.flag("with-roadmap") || !(args.flag("once-snapshot")))), "json": args.flag("json"), noAutoDrain, noAutoLand, noAutoPush, "noHotReload": args.flag("no-hot-reload"), noResearch, "onceSnapshot": args.flag("once-snapshot"), "port": clampOpsPort((Number.isFinite(parsedPort) ? parsedPort : 3040)), "researchIntervalMin": (Number.isFinite(parsedResearchIv) && (parsedResearchIv > 0) ? Math.floor(parsedResearchIv) : 0), "rex": args.flag("rex"), "storePath": args.option("store"), "unknownFlags": args.unknownFlags(KNOWN_OPS_FLAGS) };
};

/** Executes bun run ops CLI (either one-shot JSON snapshot or live loopback HTTP+SSE Mission Control server). */
export const runOpsCli = async (opts: OpsCliOptions): Promise<void> => {
  if (opts.unknownFlags.length > 0) {
    {
      console.error(`Unknown option(s): ${opts.unknownFlags.join(", ")}`);
      console.error(OPS_CLI_USAGE);
      process.exit(2);
    }
  }
  if (opts.help) {
    {
      process.stdout.write(OPS_CLI_USAGE);
      return;
    }
  }
  if (opts.onceSnapshot) {
    {
      const snap = await collectOpsSnapshot({ "includeRoadmap": opts.includeRoadmap, "storePath": opts.storePath });
      process.stdout.write(`${JSON.stringify(snap, null, 2)}\n`);
      return;
    }
  }
  if (!(opts.noHotReload) && (process.env["LION_OPS_CHILD"] !== "1")) {
    {
      const code = await runSupervisedHotReloadLoop({ "argv": process.argv.slice(2), "childEnvKey": "LION_OPS_CHILD", "entryScript": "ops.ts", "label": "ops", "repoRoot": REPOSITORY });
      process.exit(code);
    }
  }
  const isSupervisedChild = !(opts.noHotReload) && (process.env["LION_OPS_CHILD"] === "1");
  const handle = await startOpsServer({ "autoDrainWorkers": !(opts.noAutoDrain), "autoLandBranches": !(opts.noAutoLand), "autoPushMain": !(opts.noAutoPush), "autoWorkers": opts.autoWorkers, "exitOnHotReload": isSupervisedChild, "host": opts.host, "includeInitialRoadmap": opts.includeRoadmap, "port": opts.port, "preserveToken": !(opts.noHotReload), "researchIntervalMin": (opts.noResearch ? 0 : opts.researchIntervalMin), "rex": opts.rex, "storePath": opts.storePath });
  if (!(opts.json) && shouldEnableRexSupervision(opts.rex, (process.env.REX_BLOCK ?? ""), (process.env.REX_SERVER ?? ""))) {
    openInRexBrowser(handle.url);
  }
  process.stdout.write(`Lion Mission Control running at ${handle.launchUrl}\nBearer token (mode 0600): ${handle.tokenPath}\nAPI (Authorization: Bearer): ${handle.url}/api/ops/snapshot\nPress Ctrl+C to stop.\n`);
  const shutdown = async () => {
  await handle.close();
  return process.exit(0);
};
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return;
};

if (import.meta.main) {
  ((async () => await runOpsCli(parseOpsArgs(process.argv.slice(2)))))();
}
