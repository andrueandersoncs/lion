#!/usr/bin/env bun
/**
 * CLI entrypoint for @lionlang/factory:
 *   bun run packages/factory/src/cli.ts start [factory-dir] [--project <db>] [--port <n>]
 *   bun run packages/factory/src/cli.ts validate <factory-dir>
 *   bun run packages/factory/src/cli.ts diff <base-dir> <candidate-dir>
 *   bun run packages/factory/src/cli.ts intent-verify <project.json>
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { freezeAcceptance } from "./acceptance.ts";
import {
  assertPinnedRefs,
  loadBenchmarkSuite,
  runFactoryBenchmarkSuite,
} from "./bench-runner.ts";
import { recordEngineering } from "./engineering.ts";
import { observeTaskRevision, runGitSync } from "./factory-exec.ts";
import { openIntentDatabase } from "./intent-db.ts";
import { diffFactoryTrees, verifyFactoryTree } from "./ofs-verifier.ts";
import { openProjectTasks } from "./project.ts";
import { runLocalHealthScout } from "./scout.ts";
import { startFactoryStudioServer } from "./studio-server.ts";
import { effectiveTiming } from "./worker-clock.ts";

const parseStartFlags = (args: readonly string[]) => {
  let factoryDir = "factory";
  let projectDbPath: string | undefined;
  let port = 4177;
  let manual = false;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === undefined) {
      continue;
    }
    const key = tok.startsWith("-") ? tok : "directory";
    if (seen.has(key)) {
      throw new Error(`Duplicate start argument ${tok}`);
    }
    seen.add(key);
    if (tok === "--manual") {
      manual = true;
    } else if (tok === "--project" && args[i + 1] !== undefined) {
      projectDbPath = args[i + 1];
      if (!projectDbPath?.trim() || projectDbPath.startsWith("-")) {
        throw new Error("Invalid project path");
      }
      i += 1;
    } else if (tok === "--port" && args[i + 1] !== undefined) {
      port = Number(args[i + 1]);
      if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new Error("Invalid port");
      }
      i += 1;
    } else if (!tok.startsWith("-") && tok.trim()) {
      factoryDir = tok;
    } else {
      throw new Error(`Unknown start argument ${tok}`);
    }
  }
  const absFactory = resolve(factoryDir);
  const defaultProject = join(absFactory, "project.json");
  return {
    autonomyMode: manual ? ("manual" as const) : ("risk_tiered" as const),
    factoryDir: absFactory,
    projectDbPath:
      projectDbPath ??
      (existsSync(defaultProject) ? defaultProject : undefined),
    port,
  };
};

export const runFactoryCli = async (
  argv: readonly string[]
): Promise<number> => {
  const [cmd, arg1, arg2] = argv;
  if (cmd === "start" || cmd === "studio" || cmd === "project") {
    try {
      parseStartFlags(argv.slice(1));
    } catch (error) {
      console.error(String(error));
      return 2;
    }
  } else if (cmd !== "bench") {
    const count =
      cmd === "diff" ? 3 : cmd === "scout" && arg1 === undefined ? 1 : 2;
    if (
      argv.length !== count ||
      argv.slice(1).some((x) => !x.trim() || x.startsWith("-"))
    ) {
      return 2;
    }
  }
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
    const projectDbPath = join(factoryDir, "project.json");
    const report = await runLocalHealthScout({
      enqueue: false,
      factoryDir,
      ...(existsSync(projectDbPath) ? { projectDbPath } : {}),
    });
    const directory = join(dirname(factoryDir), ".lion/factory");
    const { tasks } = openProjectTasks(projectDbPath, directory);
    const engineering = await recordEngineering(
      directory,
      tasks.map(observeTaskRevision),
      projectDbPath
    );
    console.log(JSON.stringify({ ...report, engineering }, null, 2));
    return report.healthy ? 0 : 1;
  }
  if (cmd === "bench") {
    const factoryDir = resolve("factory");
    const projectDbPath = join(factoryDir, "project.json");
    const defaultHoldoutDir = join(homedir(), ".lion-holdout-bench");
    const ablate = arg2 === "--ablate" ? argv[3] : undefined;
    if (
      argv.length !== (ablate ? 4 : 3) ||
      !arg1 ||
      !/^[a-z0-9][a-z0-9_-]*$/i.test(arg1) ||
      !(arg2 === "--dry-run" || arg2 === "--execute" || ablate?.trim())
    ) {
      console.error(
        "Usage: bench <suite> <--dry-run | --execute | --ablate practice>"
      );
      return 2;
    }
    const repoRoot = dirname(factoryDir);
    const holdout = arg1 === "default" ? defaultHoldoutDir : undefined;
    const suite = loadBenchmarkSuite(factoryDir, arg1, holdout);
    assertPinnedRefs(repoRoot, suite);
    const evaluatorSha = runGitSync(repoRoot, [
      "rev-parse",
      "HEAD",
    ]).stdout.trim();
    const verifiers = new Map(
      suite.tasks.map((t) => [
        t.slug,
        freezeAcceptance(
          repoRoot,
          evaluatorSha,
          t.slug,
          holdout
            ? join(holdout, arg1, "acceptance", `${t.slug}.test.ts`)
            : undefined,
          t.startingRefSha
        ),
      ])
    );
    if (arg2 === "--dry-run") {
      console.log(
        JSON.stringify({
          evaluatorSha,
          suite: arg1,
          timing: effectiveTiming(suite),
          configurations: suite.configurations.map((c) => c.name),
          tasks: suite.tasks.map((t) => [
            t.slug,
            t.startingRefSha,
            verifiers.get(t.slug)?.digest,
          ]),
          rollouts: 3,
        })
      );
      return 0;
    }
    for (const verifier of verifiers.values()) {
      verifier.calibrate();
    }
    const report = await runFactoryBenchmarkSuite({
      factoryDir,
      ...(holdout ? { holdoutDir: holdout } : {}),
      ...(existsSync(projectDbPath) ? { projectDbPath } : {}),
      repoRoot,
      ...(ablate ? { ablate } : { rollouts: 3 }),
      suiteSlug: arg1,
      evaluatorSha,
      acceptanceDigests: Object.fromEntries(
        [...verifiers].map(([name, v]) => [
          name,
          ablate ? v.sourceDigest : v.digest,
        ])
      ),
      verifyTask: (cwd, task) => {
        const head = runGitSync(cwd, ["rev-parse", "HEAD"]).stdout.trim();
        if (!head || head === task.startingRefSha) {
          return Promise.resolve({ ok: false, output: "No candidate commit" });
        }
        return Promise.resolve(
          verifiers.get(task.slug)?.(cwd, head) ?? {
            ok: false,
            output: "No held-out test",
          }
        );
      },
    });
    console.log(JSON.stringify(report, null, 2));
    return report.summaryByConfig.every((s) => s.passAtK === 1) ? 0 : 1;
  }
  if (cmd === "start" || cmd === "studio" || cmd === "project") {
    const opts = parseStartFlags(argv.slice(1));
    const handle = await startFactoryStudioServer({
      autoResume: cmd !== "project",
      autonomyMode: cmd === "project" ? "manual" : opts.autonomyMode,
      enableScheduler: cmd !== "project",
      factoryDir: opts.factoryDir,
      ...(opts.projectDbPath === undefined
        ? {}
        : { projectDbPath: opts.projectDbPath }),
      port: opts.port,
    });
    console.log(
      cmd === "project"
        ? `Lion project database at ${handle.url}/project/`
        : `Lion Software Factory running at ${handle.url} (mode=${opts.autonomyMode}, schedules=${handle.scheduler.listSchedules().length})`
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
    "Usage: factory-cli <start [dir] [--project <db>] [--port <n>] [--manual] | project [dir] [--port <n>] | validate <dir> | diff <base-dir> <candidate-dir> | intent-verify <project.json> | scout [dir] | bench <suite> <--dry-run | --execute>>"
  );
  return 2;
};

if (import.meta.main) {
  runFactoryCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
