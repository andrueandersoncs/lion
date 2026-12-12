/**
 * CLI entrypoint for @lionlang/factory:
 *   bun run packages/factory/src/cli.ts start [factory-dir] [--intent <db>] [--port <n>]
 *   bun run packages/factory/src/cli.ts validate <factory-dir>
 *   bun run packages/factory/src/cli.ts diff <base-dir> <candidate-dir>
 *   bun run packages/factory/src/cli.ts intent-verify <intent-db.json>
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runFactoryBenchmarkSuite } from "./bench-runner.ts";
import { createMockHarness } from "./harness.ts";
import { openIntentDatabase } from "./intent-db.ts";
import { diffFactoryTrees, verifyFactoryTree } from "./ofs-verifier.ts";
import { runLocalHealthScout } from "./scout.ts";
import { startFactoryStudioServer } from "./studio-server.ts";

const parseStartFlags = (args: readonly string[]) => {
  let factoryDir = "factory";
  let intentDbPath: string | undefined;
  let port = 4177;
  let manual = false;
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === undefined) {
      continue;
    }
    if (tok === "--manual") {
      manual = true;
    } else if (tok === "--intent" && args[i + 1] !== undefined) {
      intentDbPath = args[i + 1];
      i += 1;
    } else if (tok === "--port" && args[i + 1] !== undefined) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (!tok.startsWith("--")) {
      factoryDir = tok;
    }
  }
  const absFactory = resolve(factoryDir);
  const defaultIntent = join(absFactory, "intent", "intent-db.json");
  return {
    autonomyMode: manual ? ("manual" as const) : ("risk_tiered" as const),
    factoryDir: absFactory,
    intentDbPath:
      intentDbPath ?? (existsSync(defaultIntent) ? defaultIntent : undefined),
    port,
  };
};

export const runFactoryCli = async (
  argv: readonly string[]
): Promise<number> => {
  const [cmd, arg1, arg2] = argv;
  if (cmd === "validate" && arg1 !== undefined) {
    const report = await verifyFactoryTree(arg1);
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  if (cmd === "diff" && arg1 !== undefined && arg2 !== undefined) {
    const report = await diffFactoryTrees(arg1, arg2);
    console.log(JSON.stringify(report, null, 2));
    return report.gainedViolations.length === 0 ? 0 : 1;
  }
  if (cmd === "intent-verify" && arg1 !== undefined) {
    const handle = await openIntentDatabase(arg1);
    const report = await handle.verify();
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  if (cmd === "scout") {
    const factoryDir = resolve(arg1 ?? "factory");
    const intentDbPath = join(factoryDir, "intent", "intent-db.json");
    const report = await runLocalHealthScout({
      enqueue: false,
      factoryDir,
      ...(existsSync(intentDbPath) ? { intentDbPath } : {}),
    });
    console.log(JSON.stringify(report, null, 2));
    return report.healthy ? 0 : 1;
  }
  if (cmd === "bench") {
    const suiteSlug = arg1 ?? "lion-factory-bench";
    const factoryDir = resolve("factory");
    const dryRun = argv.includes("--dry-run");
    const intentDbPath = join(factoryDir, "intent", "intent-db.json");
    const defaultHoldoutDir = join(homedir(), ".lion-holdout-bench");
    const useHoldout = existsSync(
      join(defaultHoldoutDir, suiteSlug, "suite.yaml")
    );
    const report = await runFactoryBenchmarkSuite({
      earlyStopOnFail: !dryRun,
      factoryDir,
      ...(dryRun ? { harness: createMockHarness() } : {}),
      ...(useHoldout ? { holdoutDir: defaultHoldoutDir } : {}),
      ...(existsSync(intentDbPath) ? { intentDbPath } : {}),
      repoRoot: dirname(factoryDir),
      rollouts: dryRun ? 1 : 3,
      suiteSlug,
      ...(dryRun
        ? {}
        : {
            verifyTask: (cwd) => {
              const res = spawnSync(
                "bun",
                ["run", "extract", "--changed", "--check"],
                { cwd, encoding: "utf8" }
              );
              if (res.status !== 0) {
                return Promise.resolve({
                  ok: false,
                  output: res.stderr || res.stdout,
                });
              }
              const pol = spawnSync("bun", ["run", "policy"], {
                cwd,
                encoding: "utf8",
              });
              return Promise.resolve({
                ok: pol.status === 0,
                output: pol.stderr || pol.stdout,
              });
            },
          }),
    });
    console.log(JSON.stringify(report, null, 2));
    return report.summaryByConfig.every((s) => s.passRate > 0) ? 0 : 1;
  }
  if (cmd === "start" || cmd === "studio") {
    const opts = parseStartFlags(argv.slice(1));
    const handle = await startFactoryStudioServer({
      autoResume: true,
      autonomyMode: opts.autonomyMode,
      enableScheduler: true,
      factoryDir: opts.factoryDir,
      ...(opts.intentDbPath === undefined
        ? {}
        : { intentDbPath: opts.intentDbPath }),
      port: opts.port,
    });
    console.log(
      `Lion Software Factory running at ${handle.url} (mode=${opts.autonomyMode}, schedules=${handle.scheduler.listSchedules().length})`
    );
    console.log("Press Ctrl+C to stop.");
    await new Promise<void>((resolveStop) => {
      const stop = () => {
        handle
          .close()
          .finally(resolveStop)
          .catch(() => undefined);
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    return 0;
  }
  console.error(
    "Usage: factory-cli <start [dir] [--port <n>] [--manual] | validate <dir> | diff <base-dir> <candidate-dir> | intent-verify <intent-db.json> | scout [dir] | bench [suite] [--dry-run]>"
  );
  return 2;
};

if (import.meta.main) {
  runFactoryCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
