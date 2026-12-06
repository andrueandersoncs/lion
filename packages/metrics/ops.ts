// Generated from specs/metrics/ops-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for Lion Mission Control (bun run ops) — loopback HTTP+SSE control plane visualizing and managing workers, researchers, and queued items.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { openInRexBrowser, shouldEnableRexSupervision } from "@lionlang/rex";
import { runSupervisedHotReloadLoop } from "./src/hot-reload.ts";
import { clampAutoWorkerCount, clampOpsPort } from "./src/ops-kernel.ts";
import { startOpsServer } from "./src/ops-server.ts";
import { collectOpsSnapshot } from "./src/ops-snapshot.ts";
import { readArguments } from "./src/report.ts";

export interface OpsCliOptions {
  readonly autoWorkers: number;
  readonly autonomy: boolean;
  readonly help: boolean;
  readonly host: string;
  readonly includeRoadmap: boolean;
  readonly json: boolean;
  readonly noAutoDrain: boolean;
  readonly noHotReload: boolean;
  readonly onceSnapshot: boolean;
  readonly port: number;
  readonly researchIntervalMin: number;
  readonly rex: boolean;
  readonly storePath: string | undefined;
  readonly unknownFlags: readonly string[];
  readonly workerRunFilter: string | undefined;
}

export const KNOWN_OPS_FLAGS: readonly string[] = ["autonomy", "help", "json", "no-auto-drain", "no-hot-reload", "once-snapshot", "rex", "with-roadmap"];

const OPS_CLI_USAGE: string = "Usage: bun run ops [options]\n\nOptions:\n  --port <n>               Loopback HTTP port (1024..65535, default: 3040)\n  --host <addr>            Loopback bind address (127.0.0.1 | localhost | ::1, default: 127.0.0.1)\n  --store <path>           Override shared SQLite WAL path\n  --autonomy               Enable full 24/7 autonomy (defaults to --auto-workers 2 --research-interval 60 --with-roadmap)\n  --auto-workers <n>       Set auto-drain worker concurrency target (1..16, default: 1 or 2 with --autonomy)\n  --worker-run <slug>      Optional research run filter (--run <slug>) for auto-drain worker waves\n  --research-interval <m>  Schedule charter-guarded autonomous research every M minutes (default: 0 or 60 with --autonomy)\n  --no-auto-drain          Disable automatic background worker waves on boot (toggleable in UI)\n  --no-hot-reload          Disable zero-downtime self-updating supervisor wrapper\n  --with-roadmap           Preload open research roadmap on startup\n  --rex                    Enable Superlogical Rex OSC 7501 supervision and open dashboard in Rex browser\n  --once-snapshot          Print one live OpsSnapshot JSON and exit without starting HTTP server\n  --json                   Emit structured JSON output\n  --help                   Show this help message\n";

/** Parses CLI arguments for bun run ops with strict unknown-flag validation. */
export const parseOpsArgs = (argv: readonly string[]): OpsCliOptions => {
  const args = readArguments(argv, ["auto-workers", "host", "port", "research-interval", "store", "worker-run"]);
  const autonomy = args.flag("autonomy");
  const rawPort = args.option("port");
  const parsedPort = rawPort !== undefined ? Number(rawPort) : 3040;
  const rawAutoWorkers = args.option("auto-workers");
  const parsedAutoWorkers = rawAutoWorkers !== undefined ? Number(rawAutoWorkers) : (autonomy ? 2 : 0);
  const rawResearchIv = args.option("research-interval");
  const parsedResearchIv = rawResearchIv !== undefined ? Number(rawResearchIv) : (autonomy ? 60 : 0);
  return { "autoWorkers": clampAutoWorkerCount((Number.isFinite(parsedAutoWorkers) ? Math.floor(parsedAutoWorkers) : 0)), autonomy, "help": args.flag("help"), "host": (args.option("host") ?? "127.0.0.1"), "includeRoadmap": (args.flag("with-roadmap") || autonomy), "json": args.flag("json"), "noAutoDrain": args.flag("no-auto-drain"), "noHotReload": args.flag("no-hot-reload"), "onceSnapshot": args.flag("once-snapshot"), "port": clampOpsPort((Number.isFinite(parsedPort) ? parsedPort : 3040)), "researchIntervalMin": (Number.isFinite(parsedResearchIv) && (parsedResearchIv > 0) ? Math.floor(parsedResearchIv) : 0), "rex": args.flag("rex"), "storePath": args.option("store"), "unknownFlags": args.unknownFlags(KNOWN_OPS_FLAGS), "workerRunFilter": args.option("worker-run") };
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
      const code = await runSupervisedHotReloadLoop({ "argv": process.argv.slice(2), "childEnvKey": "LION_OPS_CHILD", "entryScript": "ops.ts", "label": "ops" });
      process.exit(code);
    }
  }
  const isSupervisedChild = !(opts.noHotReload) && (process.env["LION_OPS_CHILD"] === "1");
  const handle = await startOpsServer({ "autoDrainWorkers": !(opts.noAutoDrain), "autoWorkers": opts.autoWorkers, "exitOnHotReload": isSupervisedChild, "host": opts.host, "includeInitialRoadmap": opts.includeRoadmap, "port": opts.port, "preserveToken": !(opts.noHotReload), "researchIntervalMin": (opts.researchIntervalMin > 0 ? opts.researchIntervalMin : undefined), "rex": opts.rex, "storePath": opts.storePath, "workerRunFilter": opts.workerRunFilter });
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
