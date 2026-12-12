import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { recordEngineering } from "../engineering.ts";
import { observeTaskRevision } from "../factory-exec.ts";
import { buildInitialFactoryTask } from "../factory-metrics.ts";
import { buildSanitizedGitEnv } from "../harness.ts";

it.prop(
  "only the exact archived landing or a clean matching checkout supplies revision evidence",
  { value: Schema.Int },
  ({ value }) => {
    const cwd = mkdtempSync(join(tmpdir(), "lion-fresh-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        env: buildSanitizedGitEnv(),
        encoding: "utf8",
      }).trim();
    try {
      const task = buildInitialFactoryTask({
        id: "audit",
        input: { title: "Check", goal: "Check the recorded tree" },
        worktreePath: cwd,
        baseSha: "base",
        branch: null,
      });
      const stale = (t: typeof task) =>
        expect(observeTaskRevision(t).gitStatus).not.toBe("");
      stale({ ...task, worktreePath: null });
      stale({ ...task, worktreePath: join(cwd, "removed") });
      stale(task);
      git("init", "-q", "-b", "main");
      git(
        "-c",
        "user.name=Factory",
        "-c",
        "user.email=local@example.invalid",
        "commit",
        "-qm",
        "seed",
        "--allow-empty"
      );
      task.headSha = git("rev-parse", "HEAD");
      expect(observeTaskRevision(task)).toBe(task);
      stale({ ...task, headSha: "moved" });
      writeFileSync(join(cwd, "extra"), String(value));
      stale(task);
      stale({ ...task, mergedSha: task.headSha });
      stale({ ...task, mergedAt: "then", mergedSha: "moved" });
      const archived = { ...task, mergedAt: "then", mergedSha: task.headSha };
      expect(observeTaskRevision(archived)).toBe(archived);
      expect(task.gitStatus).toBe("");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
it.effect.prop(
  "a large registry preserves every dependency and counts each task once across partitions",
  { reverse: Schema.Boolean },
  ({ reverse }) =>
    Effect.promise(async () => {
      const dir = mkdtempSync(join(tmpdir(), "lion-scout-size-"));
      try {
        const tasks = Array.from({ length: 500 }, (_, i) => {
          const t = buildInitialFactoryTask({
            id: `task-${i}`,
            input: { goal: "repair", title: "defect" },
            worktreePath: null,
            branch: null,
            baseSha: "a",
          });
          t.headSha = "b";
          t.riskTier = "high";
          const stageRuns = [
            "triage",
            "spec",
            "implement",
            "review",
            "verify",
          ].map((stage, j) => ({
            stage,
            worker: stage,
            ok: false,
            headSha: j < 2 ? "a" : "b",
            executionMode: "inline" as const,
            exitCode: 1,
            startedAt: "start",
            finishedAt: "end",
            promptPreview: "",
            output: "",
          }));
          return { ...t, stageRuns };
        });
        const sample = {
          sha: "current",
          outcomes: [0, 499].map((i) => ({
            task: `task-${i}`,
            key: "same",
            landing: "b",
            status: "regressed",
          })),
        };
        const report = await recordEngineering(
          dir,
          reverse ? tasks.reverse() : tasks,
          undefined,
          sample
        );
        expect(report.ready).toHaveLength(500);
        expect(report.ready.every((a) => a.id === "purpose")).toBe(true);
        expect(report.blocked).toHaveLength(500 * 73);
        expect(report.recurring).toHaveLength(23);
        expect(report.recurring.every((r) => r.tasks === 500)).toBe(true);
        expect(report.reminders.map((r) => r.id)).toEqual(["purpose"]);
        expect(
          report.concerns.filter((r) => r.reason === "regressed")
        ).toHaveLength(2);
        expect(report.matchedReports).toEqual([]);
        await expect(
          recordEngineering(dir, [...tasks, ...tasks])
        ).rejects.toThrow("Duplicate task");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);
