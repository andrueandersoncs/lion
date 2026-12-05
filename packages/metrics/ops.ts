// Generated from specs/metrics/ops-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for Lion Mission Control (bun run ops) — loopback HTTP+SSE control plane visualizing and managing workers, researchers, and queued items.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { clampOpsPort } from "./src/ops-kernel.ts";
import { startOpsServer } from "./src/ops-server.ts";
import { collectOpsSnapshot } from "./src/ops-snapshot.ts";
import { runOpsFormalVerification } from "./src/ops-ui.ts";
import { readArguments } from "./src/report.ts";

export interface OpsCliOptions {
  readonly help: boolean;
  readonly host: string;
  readonly includeRoadmap: boolean;
  readonly json: boolean;
  readonly onceSnapshot: boolean;
  readonly port: number;
  readonly storePath: string | undefined;
  readonly unknownFlags: readonly string[];
  readonly verifyProofsJson: boolean;
}

export const KNOWN_OPS_FLAGS: readonly string[] = ["help", "json", "once-snapshot", "verify-proofs-json", "with-roadmap"];

const OPS_CLI_USAGE: string = "Usage: bun run ops [options]\n\nOptions:\n  --port <n>          Loopback HTTP port (1024..65535, default: 3040)\n  --host <addr>       Loopback bind address (127.0.0.1 | localhost | ::1, default: 127.0.0.1)\n  --store <path>      Override shared SQLite WAL path\n  --with-roadmap      Preload open research roadmap on startup\n  --once-snapshot     Print one live OpsSnapshot JSON and exit without starting HTTP server\n  --json              Emit structured JSON output\n  --help              Show this help message\n";

/** Parses CLI arguments for bun run ops with strict unknown-flag validation. */
export const parseOpsArgs = (argv: readonly string[]): OpsCliOptions => {
  const args = readArguments(argv, ["host", "port", "store"]);
  const rawPort = args.option("port");
  const parsedPort = rawPort !== undefined ? Number(rawPort) : 3040;
  return { "help": args.flag("help"), "host": (args.option("host") ?? "127.0.0.1"), "includeRoadmap": args.flag("with-roadmap"), "json": args.flag("json"), "onceSnapshot": args.flag("once-snapshot"), "port": clampOpsPort((Number.isFinite(parsedPort) ? parsedPort : 3040)), "storePath": args.option("store"), "unknownFlags": args.unknownFlags(KNOWN_OPS_FLAGS), "verifyProofsJson": args.flag("verify-proofs-json") };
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
  if (opts.verifyProofsJson) {
    {
      const checks = runOpsFormalVerification();
      process.stdout.write(`${JSON.stringify(checks)}\n`);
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
  const handle = await startOpsServer({ "host": opts.host, "includeInitialRoadmap": opts.includeRoadmap, "port": opts.port, "storePath": opts.storePath });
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
