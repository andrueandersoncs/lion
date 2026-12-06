import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import type { AgentModelRequest, ModelAdapter } from "@lionlang/agent/runtime";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import { enqueueWorkTask } from "../work-queue.ts";
import { buildWorkerSelfRepairPrompt, runWorkerPool } from "../worker-cli.ts";

const SLUG_RE = /^[a-z0-9]{4,10}$/;

const slugSchema = Schema.String.check(
  Schema.isMinLength(4),
  Schema.isMaxLength(10),
  Schema.isPattern(SLUG_RE)
);
const changedCountSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 25, minimum: 0 })
);
const handoffExtraLenSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 3400, minimum: 0 })
);

const git = (cwd: string, args: readonly string[]): void => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
};

describe("Worker self-repair handoff preservation and transient build-lock filtering", () => {
  it.prop(
    "buildWorkerSelfRepairPrompt preserves bounded prior handoffs and adapts empty vs non-empty diff guidance",
    {
      changedCount: changedCountSchema,
      handoffExtraLen: handoffExtraLenSchema,
      slug: slugSchema,
    },
    ({ changedCount, handoffExtraLen, slug }) => {
      const marker = `HANDOFF_${slug}`;
      const priorText = `${marker}_${"x".repeat(handoffExtraLen)}`;
      const changedFiles = Array.from(
        { length: changedCount },
        (_, i) => `specs/metrics/mod-${i}.lion.json`
      );
      const prompt = buildWorkerSelfRepairPrompt(
        `task-${slug}`,
        `Fix ${slug}`,
        1,
        2,
        "empty-diff:no-changes-produced",
        priorText,
        changedFiles,
        "bun run check"
      );

      expect(prompt).toContain("Prior attempt summary / handoff");
      expect(prompt).toContain(marker);
      expect(prompt.length).toBeLessThan(4600);
      if (handoffExtraLen > 3100) {
        expect(prompt).not.toContain("x".repeat(3050));
      }

      if (changedCount === 0) {
        expect(prompt).toContain(
          "No files have been modified yet in this worktree."
        );
        expect(prompt).not.toContain(
          "Modified files currently in this worktree"
        );
      } else {
        expect(prompt).toContain(
          `Modified files currently in this worktree (${changedCount})`
        );
        expect(prompt).toContain("specs/metrics/mod-0.lion.json");
      }

      const emptyHandoffPrompt = buildWorkerSelfRepairPrompt(
        `task-${slug}`,
        undefined,
        1,
        1,
        "validate-failed",
        "   ",
        [],
        "bun run check"
      );
      expect(emptyHandoffPrompt).not.toContain(
        "Prior attempt summary / handoff"
      );
    }
  );

  it.effect.prop(
    "runWorkerPool ignores transient *.building.json artifacts in worktree gate and forwards pass-1 handoff to self-repair",
    {
      slug: slugSchema,
    },
    ({ slug }) =>
      Effect.gen(function* () {
        const tmp = mkdtempSync(join(tmpdir(), "lion-self-repair-handoff-"));
        const repoDir = join(tmp, "repo");
        const storePath = join(tmp, "project.sqlite");
        try {
          mkdirSync(join(repoDir, "research"), { recursive: true });
          writeFileSync(join(repoDir, "README.md"), "# test\n", "utf8");
          git(repoDir, ["init", "-b", "main"]);
          git(repoDir, ["config", "user.email", "lion-test@example.com"]);
          git(repoDir, ["config", "user.name", "Lion Test"]);
          git(repoDir, ["add", "-A"]);
          git(repoDir, ["commit", "-m", "init"]);

          const taskId = `fix-repair-${slug}`;
          yield* Effect.promise(() =>
            withSharedQueueRetry(repoDir, storePath, async (h) => {
              await enqueueWorkTask(h.session, {
                id: taskId,
                magnitude: "S",
                title: `Deliver artifact for ${slug}`,
              });
            })
          );

          const observedRepairPrompts: string[] = [];
          let passIndex = 0;

          const adapter: ModelAdapter = {
            generate: (req: AgentModelRequest) =>
              Effect.sync(() => {
                const firstUser =
                  req.messages.find((m) => m.role === "user")?.content ?? "";
                const hasToolResult = req.messages.some(
                  (m) => m.role === "tool"
                );
                if (firstUser.includes("Self-repair continuation pass")) {
                  if (!hasToolResult) {
                    observedRepairPrompts.push(firstUser);
                    return {
                      text: "applying fix from handoff",
                      toolCalls: [
                        {
                          args: {
                            content: `delivered-${slug}\n`,
                            path: "delivered.txt",
                          },
                          id: "write-real-file",
                          tool: "write-file",
                        },
                      ],
                      usage: { completionTokens: 15, promptTokens: 40 },
                    };
                  }
                  return {
                    text: `completed-${slug}`,
                    usage: { completionTokens: 10, promptTokens: 30 },
                  };
                }

                // Pass 1: writes ONLY a transient .building.json lock file and emits a handoff summary.
                passIndex += 1;
                if (passIndex === 1) {
                  return {
                    text: "writing transient building file",
                    toolCalls: [
                      {
                        args: {
                          content: '{"building":true}\n',
                          path: "research/live-probes.building.json",
                        },
                        id: "write-building-lock",
                        tool: "write-file",
                      },
                    ],
                    usage: { completionTokens: 15, promptTokens: 40 },
                  };
                }
                return {
                  text: `READY_HANDOFF_${slug}: write delivered.txt directly without re-scanning.`,
                  usage: { completionTokens: 15, promptTokens: 40 },
                };
              }),
            summarize: () => Effect.succeed("summary"),
          };

          const report = yield* Effect.promise(() =>
            runWorkerPool({
              concurrency: 1,
              drainMergeQueue: false,
              lionModelAdapter: adapter,
              maxRepairs: 1,
              maxTurns: 4,
              noDefaultValidate: true,
              once: true,
              repoRoot: repoDir,
              runner: "lion",
              storePath,
              targetBranch: "main",
              taskId,
            })
          );

          expect(report.completed).toBe(1);
          expect(report.failed).toBe(0);
          expect(report.outcomes[0]?.ok).toBe(true);
          expect(report.outcomes[0]?.selfRepairs).toBe(1);
          expect(observedRepairPrompts.length).toBe(1);
          expect(observedRepairPrompts[0]).toContain(`READY_HANDOFF_${slug}`);
          expect(observedRepairPrompts[0]).toContain(
            "No files have been modified yet"
          );
          expect(existsSync(join(repoDir, "delivered.txt"))).toBe(false);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
