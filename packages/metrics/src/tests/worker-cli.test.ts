import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseWorkerArgs } from "../../worker.ts";
import {
  clampHeartbeatMs,
  clampWorkerConcurrency,
  parseAgyStreamJson,
  resolveAgentBinary,
  resolveRunnerKind,
  runAgentPrompt,
  runAgentPromptAsync,
} from "../agent-runner.ts";
import { cleanGitEnv } from "../git-env.ts";
import { openSharedQueueSession, queryQueueStatus } from "../queue-cli.ts";
import { claimWorkTask, enqueueWorkTask } from "../work-queue.ts";
import { runWorkerPool, sanitizeBranchSegment } from "../worker-cli.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const git = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`
    );
  }
  return (res.stdout ?? "").trim();
};

describe("agent-runner (agy stream-json) and bun run worker parallel pool", () => {
  it.prop(
    "clamping theorems, runner normalization, flag validation, and agy stream-json timeline parsing hold",
    {
      concurrency: intBetween(-10, 64),
      editFirst: Arbitrary.schema(Schema.Boolean),
      seg: segArb,
      ttlMs: intBetween(1000, 200_000),
    },
    ({ concurrency, editFirst, seg, ttlMs }) => {
      const c = clampWorkerConcurrency(concurrency);
      expect(c).toBeGreaterThanOrEqual(1);
      expect(c).toBeLessThanOrEqual(16);

      const hb = clampHeartbeatMs(ttlMs);
      expect(hb).toBeGreaterThanOrEqual(500);
      expect(hb).toBeLessThanOrEqual(30_000);
      expect(hb).toBeLessThan(ttlMs);

      expect(resolveRunnerKind("agy")).toBe("agy");
      expect(resolveRunnerKind("claude")).toBe("claude");
      expect(resolveRunnerKind("cmd")).toBe("cmd");
      expect(resolveRunnerKind(undefined)).toBe("agy");
      expect(resolveRunnerKind("unknown")).toBe("agy");

      expect(sanitizeBranchSegment(`task/${seg}:1`)).toBe(`task-${seg}-1`);

      const parsedFlags = parseWorkerArgs([
        "--concurrency",
        String(concurrency),
        "--runner",
        "agy",
        "--model",
        "gemini-4-neon-medium",
        "--scope",
        `write:packages/${seg}`,
        "--drain-merge-queue",
        "--bogus",
      ]);
      expect(parsedFlags.concurrency).toBe(c);
      expect(parsedFlags.runner).toBe("agy");
      expect(parsedFlags.model).toBe("gemini-4-neon-medium");
      expect(parsedFlags.scopes).toEqual([`write:packages/${seg}`]);
      expect(parsedFlags.drainMergeQueue).toBe(true);
      expect(parsedFlags.unknownFlags).toContain("bogus");

      // Real agy v1.5.5 stream-json NDJSON parsing:
      const primeEvent = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 2,
          step_type: "tool",
          tool_info: {
            name: "run_command",
            output: "Command exited with code 0.\n\nLion primed\n",
            parameters: {
              CommandLine: `bun run project:prime --files packages/${seg}.ts`,
            },
          },
          tool_name: "run_command",
        },
      });
      const editEvent = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 3,
          step_type: "tool",
          tool_info: {
            name: "replace_file_content",
            output: "Applied 1 edit",
            parameters: { TargetFile: `packages/${seg}.ts` },
          },
          tool_name: "replace_file_content",
        },
      });
      const lintFailEvent = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 4,
          step_type: "tool",
          tool_info: {
            name: "run_command",
            output: "Command exited with code 1.\n\nBiome error",
            parameters: { CommandLine: "bun run check" },
          },
          tool_name: "run_command",
        },
      });
      const policyFailEvent = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 5,
          step_type: "tool",
          tool_info: {
            name: "run_command",
            output: "Command exited with code 1.\n\nPolicy error",
            parameters: { CommandLine: "bun run policy" },
          },
          tool_name: "run_command",
        },
      });
      const resp1 = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 1,
          step_type: "agent_response",
        },
      });
      const resp2 = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 6,
          step_type: "agent_response",
        },
      });
      const resultLine = JSON.stringify({
        event: "result",
        result: {
          duration_seconds: 4.2,
          num_turns: 1,
          response: "Done",
          status: "SUCCESS",
          usage: {
            cache_read_tokens: 1000,
            input_tokens: 2000,
            output_tokens: 150,
            thinking_tokens: 50,
            total_tokens: 2200,
          },
        },
      });

      const ordered = editFirst
        ? [
            "warning: non-json stderr line",
            resp1,
            editEvent,
            primeEvent,
            lintFailEvent,
            policyFailEvent,
            resp2,
            resultLine,
          ]
        : [
            resp1,
            primeEvent,
            editEvent,
            lintFailEvent,
            policyFailEvent,
            resp2,
            resultLine,
          ];
      const parsed = parseAgyStreamJson(ordered.join("\n"), `r-${seg}#0`);
      // True LLM turn count is 2 agent_response steps even though agy result.num_turns=1
      expect(parsed.turns).toBe(2);
      expect(parsed.totalTokens).toBe(2200);
      expect(parsed.queriedBeforeFirstEdit).toBe(!editFirst);
      expect(parsed.lintBounces).toBe(1);
      expect(parsed.policyBounces).toBe(1);
      expect(parsed.extractBounces).toBe(0);
      expect(parsed.retries).toBe(0);
      expect(parsed.commands.length).toBe(3);
      expect(parsed.status).toBe("SUCCESS");

      // Custom cmd runner executes cleanly
      expect(resolveAgentBinary("cmd")).toBe("sh");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "spawns N parallel isolated worktrees, reclaims an expired lease at epoch 2, lands all disjoint commits into main via CAS merge-queue, and leaks zero worktrees",
    {
      seed: segArb,
      workerCount: intBetween(3, 4),
    },
    ({ seed, workerCount }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-worker-pool-"));
        const repoRoot = join(tmp, "repo");
        const storePath = join(tmp, "shared.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repoRoot]);
          git(repoRoot, ["config", "user.email", "worker@lion.dev"]);
          git(repoRoot, ["config", "user.name", "Lion Worker"]);
          writeFileSync(join(repoRoot, "README.md"), "base\n", "utf8");
          git(repoRoot, ["add", "README.md"]);
          git(repoRoot, ["commit", "-m", "init"]);

          // Enqueue workerCount disjoint tasks and simulate a crashed worker holding an expired lease on task 1
          const setup = await openSharedQueueSession(repoRoot, storePath);
          try {
            for (let i = 1; i <= workerCount; i += 1) {
              await enqueueWorkTask(setup.session, {
                createdAtMs: 1000 + i,
                id: `task-${seed}-${i}`,
                magnitude: "S",
                title: `Disjoint feature ${i} [scope:write:task-${seed}-${i}.txt]`,
              });
            }
            // Simulate crashed worker-0 claiming task-1 at t=1000 with TTL=1000ms (expires at 2000)
            await claimWorkTask(setup.session, {
              agentId: "crashed-worker-0",
              nowMs: 1000,
              taskId: `task-${seed}-1`,
              ttlMs: 1000,
            });
          } finally {
            setup.close();
          }

          // Also verify sync & async cmd runners preserve $HOME/$PATH and execute concurrently
          const cmdRes = runAgentPrompt({
            customCmd: 'test -n "$HOME" && echo WORKER_CMD_OK',
            cwd: repoRoot,
            prompt: "smoke",
            runner: "cmd",
          });
          expect(cmdRes.exitCode).toBe(0);
          expect(cmdRes.rawStdout).toContain("WORKER_CMD_OK");
          const asyncResults = await Promise.all([
            runAgentPromptAsync({
              customCmd: 'test -n "$HOME" && echo ASYNC_1',
              cwd: repoRoot,
              prompt: "a1",
              runner: "cmd",
            }),
            runAgentPromptAsync({
              customCmd: 'test -n "$HOME" && echo ASYNC_2',
              cwd: repoRoot,
              prompt: "a2",
              runner: "cmd",
            }),
          ]);
          expect(asyncResults.every((r) => r.exitCode === 0)).toBe(true);

          // Run N parallel workers at clockNowMs=5000 (past crashed-worker-0's expiry!) with merge-queue draining
          const observedLocks = new Set<string>();
          const report = await runWorkerPool({
            clockNowMs: 5000,
            concurrency: workerCount,
            drainMergeQueue: true,
            executeTask: async ({ taskId, worktreeDir }) => {
              const live = await openSharedQueueSession(repoRoot, storePath);
              try {
                const liveSnap = await queryQueueStatus(
                  live.session,
                  storePath
                );
                if (
                  liveSnap.scopeLocks.some(
                    (l) =>
                      l.task_id === taskId &&
                      l.path_prefix === `${taskId}.txt` &&
                      l.mode === "write"
                  )
                ) {
                  observedLocks.add(taskId);
                }
              } finally {
                live.close();
              }
              const fileName = `${taskId}.txt`;
              writeFileSync(
                join(worktreeDir, fileName),
                `done:${taskId}\n`,
                "utf8"
              );
              // Leave task 1 uncommitted to prove the worker orchestrator auto-commits verified worktree changes, while committing sibling tasks directly.
              if (!taskId.endsWith("-1")) {
                git(worktreeDir, ["add", fileName]);
                git(worktreeDir, ["commit", "-m", `feat: ${taskId}`]);
              }
              return { ok: true, turns: 2 };
            },
            repoRoot,
            storePath,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `pool-${seed}`,
          });

          expect(report.completed).toBe(workerCount);
          expect(report.failed).toBe(0);
          expect(report.outcomes.length).toBe(workerCount);
          const uniqueTasks = new Set(report.outcomes.map((o) => o.taskId));
          expect(uniqueTasks.size).toBe(workerCount);

          // Reclaimed task-1 MUST have strictly monotonic epoch === 2
          const task1Outcome = report.outcomes.find(
            (o) => o.taskId === `task-${seed}-1`
          );
          expect(task1Outcome?.epoch).toBe(2);

          // Speculative merge-queue landed all workerCount branches atomically onto main
          expect(report.mergeReport?.cycle.merged.length).toBe(workerCount);
          expect(report.mergeReport?.cycle.rejected.length).toBe(0);
          for (let i = 1; i <= workerCount; i += 1) {
            expect(existsSync(join(repoRoot, `task-${seed}-${i}.txt`))).toBe(
              true
            );
          }

          // Shared DB shows zero remaining claimable tasks, all done, and every per-task scope lock acquired while active & cleanly released on completion
          expect(observedLocks.size).toBe(workerCount);
          const verify = await openSharedQueueSession(repoRoot, storePath);
          try {
            const snap = await queryQueueStatus(verify.session, storePath);
            expect(snap.claimable.length).toBe(0);
            expect(snap.tasks.every((t) => t.status === "done")).toBe(true);
            expect(snap.scopeLocks.length).toBe(0);
          } finally {
            verify.close();
          }

          // Zero leaked worktrees (only main repo remains)
          const wtList = git(repoRoot, ["worktree", "list", "--porcelain"]);
          const wtCount = wtList
            .split("\n")
            .filter((l) => l.startsWith("worktree ")).length;
          expect(wtCount).toBe(1);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
