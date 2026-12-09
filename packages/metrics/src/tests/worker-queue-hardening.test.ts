import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseWorkerArgs } from "../../worker.ts";
import { DEFAULT_WORKER_MODEL } from "../agent-runner.ts";
import { cleanGitEnv } from "../git-env.ts";
import { classifyWorkerRepairWaveAction } from "../infinite-retry-kernel.ts";
import {
  DEFAULT_MERGE_VALIDATE_CMD,
  resolveGeneratedMergeConflicts,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  claimNextClaimableWork,
  openSharedQueueSession,
  queryQueueStatus,
} from "../queue-cli.ts";
import { enqueueWorkTask } from "../work-queue.ts";
import {
  DEFAULT_WORKER_VALIDATE_CMD,
  resolveSharedWorkerRunsDir,
  runWorkerPool,
} from "../worker-cli.ts";
import { shouldAllowWorkerCompletion } from "../worker-procedure-kernel.ts";

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const initGitRepo = (dir: string): void => {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "qa@lionlang.dev"]);
  git(dir, ["config", "user.name", "Lion QA"]);
  writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n- base\n", "utf8");
  writeFileSync(join(dir, "handwritten.ts"), "export const v = 0;\n", "utf8");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: initial commit"]);
};

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));
const smallIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 10, minimum: -2 })
);

describe("worker queue, generated-file merge-queue, and @lionlang/ui QA hardening", () => {
  it.prop(
    "shouldAllowWorkerCompletion and classifyWorkerRepairWaveAction enforce fail-closed empty-diff and progress-aware self-repair laws",
    {
      hasCommits: Schema.Boolean,
      madeProgress: Schema.Boolean,
      maxStalls: smallIntArb,
      ok: Schema.Boolean,
      stalls: smallIntArb,
    },
    ({ hasCommits, madeProgress, maxStalls, ok, stalls }) => {
      expect(shouldAllowWorkerCompletion(ok, hasCommits)).toBe(
        ok && hasCommits
      );
      if (!hasCommits) {
        expect(shouldAllowWorkerCompletion(ok, false)).toBe(false);
      }

      const cap = maxStalls > 0 ? maxStalls : 1;
      const action = classifyWorkerRepairWaveAction(
        ok,
        madeProgress,
        stalls,
        maxStalls
      );
      if (ok) {
        expect(action).toBe("complete");
      } else if (madeProgress || stalls < cap) {
        expect(action).toBe("continue_repair");
      } else {
        expect(action).toBe("rotate_open");
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "parseWorkerArgs defaults to frontier worker model, parses --effort, --max-repairs, and --no-default-validate, and rejects removed --task",
    {
      effort: Schema.Literals(["low", "medium", "high", "xhigh", "max"]),
      slug: slugArb,
    },
    ({ effort, slug }) => {
      const defaults = parseWorkerArgs([]);
      expect(defaults.model).toBe(DEFAULT_WORKER_MODEL);
      expect(defaults.unknownFlags).toEqual([]);

      const parsed = parseWorkerArgs([
        "--effort",
        effort,
        "--max-repairs",
        "2",
        "--no-default-validate",
      ]);
      expect(parsed.effort).toBe(effort);
      expect(parsed.maxRepairs).toBe(2);
      expect(parsed.noDefaultValidate).toBe(true);
      expect(parsed.unknownFlags).toEqual([]);
      expect(
        parseWorkerArgs(["--task", `res-df-${slug}`]).unknownFlags
      ).toContain("task");
      expect(DEFAULT_WORKER_VALIDATE_CMD).toBe(
        "bun run extract --check && bun run typecheck"
      );
      const stages = DEFAULT_MERGE_VALIDATE_CMD.split("&&").map((s) =>
        s.trim()
      );
      expect(stages).toContain("bun run extract --changed --check");
      expect(stages).toContain("bun run typecheck");
      expect(stages).toContain("bun run check");
      expect(stages.at(-1)).toBe("bun run policy --new-only");
      expect(stages.indexOf("bun run extract --changed --check")).toBeLessThan(
        stages.indexOf("bun run typecheck")
      );
      expect(stages.indexOf("bun run typecheck")).toBeLessThan(
        stages.indexOf("bun run check")
      );
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "worker pool drains oldest-first FIFO, fails closed on empty-diff no-op runs, and shares reports across worktrees",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-wq-harden-"));
        const repoDir = join(tmpDir, "repo");
        const storePath = join(tmpDir, "shared/lion-project.sqlite");
        try {
          execFileSync("mkdir", ["-p", repoDir]);
          initGitRepo(repoDir);
          const h = await openSharedQueueSession(repoDir, storePath);
          try {
            // Older task has lexicographically larger ID (`res-df-older-*`), newer task has smaller ID (`aaa-newer-*`)
            await enqueueWorkTask(h.session, {
              createdAtMs: 1001,
              id: `aaa-first-${slug}`,
              magnitude: "S",
              title: "Newer alphabetical task",
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 1000,
              id: `res-df-target-${slug}`,
              magnitude: "S",
              title: "Older dogfooding task claimed first via FIFO",
            });
            const oldest = await claimNextClaimableWork(h.session, {
              agentId: "probe-agent",
              nowMs: 1100,
              ttlMs: 30_000,
            });
            expect(oldest?.taskId).toBe(`res-df-target-${slug}`);
          } finally {
            h.close();
          }

          // Generic FIFO worker claims next oldest open task (aaa-first) and fails closed on 0-commit empty diff
          const report = await runWorkerPool({
            clockNowMs: 2000,
            concurrency: 1,
            drainMergeQueue: false,
            executeTask: () => Promise.resolve({ ok: true, turns: 1 }),
            once: true,
            repoRoot: repoDir,
            storePath,
            targetBranch: "main",
            workerPrefix: `noop-${slug}`,
          });
          expect(report.completed).toBe(0);
          expect(report.failed).toBe(1);
          expect(report.outcomes[0]?.taskId).toBe(`aaa-first-${slug}`);
          expect(report.outcomes[0]?.error).toBe(
            "empty-diff:no-changes-produced"
          );
          expect(report.outcomes[0]?.mergedQueued).toBe(false);

          // Report must live in shared directory next to storePath and be visible to Mission Control snapshot
          const sharedDir = resolveSharedWorkerRunsDir(repoDir, storePath);
          expect(sharedDir).toBe(join(tmpDir, "shared/lion-worker-runs"));
          expect(existsSync(report.outcomes[0]?.reportPath ?? "")).toBe(true);

          const snap = await collectOpsSnapshot({
            repoRoot: repoDir,
            storePath,
          });
          expect(snap.tasks.map((t) => t.id)).toEqual([
            `res-df-target-${slug}`,
            `aaa-first-${slug}`,
          ]);
          expect(
            snap.workerRuns.some(
              (r) => r.taskId === `aaa-first-${slug}` && !r.ok
            )
          ).toBe(true);

          // Task must remain open (lease released, NOT marked done)
          const checkHandle = await openSharedQueueSession(repoDir, storePath, {
            readOnly: true,
          });
          try {
            const q = await queryQueueStatus(checkHandle.session, storePath);
            const row = q.tasks.find(
              (t) => (t as { readonly id?: unknown }).id === `aaa-first-${slug}`
            ) as { readonly status?: unknown } | undefined;
            expect(row?.status).toBe("open");
          } finally {
            checkHandle.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "merge-queue auto-resolves generated-only conflicts (CHANGELOG.md) while rejecting handwritten conflicts",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-gen-"));
        try {
          initGitRepo(tmpDir);
          const baseSha = git(tmpDir, ["rev-parse", "main"]);

          // Branch A modifies generated CHANGELOG.md + disjoint file a.txt
          git(tmpDir, ["checkout", "-b", `worker/a-${slug}`, baseSha]);
          writeFileSync(
            join(tmpDir, "CHANGELOG.md"),
            "# Changelog\n\n- from A\n",
            "utf8"
          );
          writeFileSync(join(tmpDir, `a-${slug}.txt`), "A\n", "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: branch A"]);

          // Branch B modifies generated CHANGELOG.md + disjoint file b.txt
          git(tmpDir, ["checkout", "-b", `worker/b-${slug}`, baseSha]);
          writeFileSync(
            join(tmpDir, "CHANGELOG.md"),
            "# Changelog\n\n- from B\n",
            "utf8"
          );
          writeFileSync(join(tmpDir, `b-${slug}.txt`), "B\n", "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: branch B"]);

          // Branch C creates a genuine handwritten conflict with main
          git(tmpDir, ["checkout", "main"]);
          writeFileSync(
            join(tmpDir, "handwritten.ts"),
            "export const v = 1;\n",
            "utf8"
          );
          git(tmpDir, ["add", "handwritten.ts"]);
          git(tmpDir, ["commit", "-m", "feat: main handwritten edit"]);

          git(tmpDir, ["checkout", "-b", `worker/c-${slug}`, baseSha]);
          writeFileSync(
            join(tmpDir, "handwritten.ts"),
            "export const v = 99;\n",
            "utf8"
          );
          git(tmpDir, ["add", "handwritten.ts"]);
          git(tmpDir, ["commit", "-m", "feat: conflicting handwritten edit"]);
          git(tmpDir, ["checkout", "main"]);

          // Generated-only conflict between worker/a and worker/b must merge cleanly!
          const res = await runGitSpeculativeMergeCycle({
            branches: [`worker/a-${slug}`, `worker/b-${slug}`],
            dryRun: false,
            noDefaultValidate: true,
            repoRoot: tmpDir,
            targetBranch: "main",
            useDb: false,
          });
          expect(res.cycle.merged.length).toBe(2);
          expect(res.cycle.rejected.length).toBe(0);
          expect(existsSync(join(tmpDir, `a-${slug}.txt`))).toBe(true);
          expect(existsSync(join(tmpDir, `b-${slug}.txt`))).toBe(true);

          // Handwritten conflict on worker/c must still be rejected cleanly!
          const badRes = await runGitSpeculativeMergeCycle({
            branches: [`worker/c-${slug}`],
            dryRun: true,
            noDefaultValidate: true,
            repoRoot: tmpDir,
            targetBranch: "main",
            useDb: false,
          });
          expect(badRes.cycle.merged.length).toBe(0);
          expect(badRes.cycle.rejected.length).toBe(1);
          expect(typeof resolveGeneratedMergeConflicts).toBe("function");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
