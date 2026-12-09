import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { runGitSpeculativeMergeCycle } from "../merge-queue-cli.ts";
import {
  advanceTargetRefCas,
  recoverStaleMergeQueueItems,
} from "../merge-queue-recovery.ts";
import { recordIntentSignal } from "../ops-alignment.ts";
import {
  checkAlignmentEvalHealth,
  recordAndCheckOpsSelfEval,
} from "../ops-conductor.ts";
import { readResearchRunReports } from "../ops-snapshot-readers.ts";
import {
  buildOpsAutoDrainCmdArgs,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { buildSelectiveBatchRegenCmd } from "../regen.ts";
import {
  prepareResearchWorktreeForRun,
  releaseOrphanResearchBranchWorktree,
} from "../research-execute-helpers.ts";
import { reconcileZombieResearchRuns } from "../research-watchdog.ts";
import {
  enqueueMergeItem,
  enqueueWorkTask,
  extractTaskIdFromMergeItem,
  queryRows,
} from "../work-queue.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,10}$/))
);

const gitIn = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: "pipe",
  }).trim();

const gitInitTempRepo = (dir: string): string => {
  gitIn(dir, ["init", "-b", "main"]);
  gitIn(dir, ["config", "user.email", "qa@lionlang.dev"]);
  gitIn(dir, ["config", "user.name", "Lion Live QA"]);
  writeFileSync(join(dir, "README.md"), "# demo\n", "utf8");
  gitIn(dir, ["add", "README.md"]);
  gitIn(dir, ["commit", "-m", "init"]);
  return gitIn(dir, ["rev-parse", "HEAD"]);
};

describe("Mission Control Live QA Structural Resilience", () => {
  it.prop(
    "buildOpsAutoDrainCmdArgs suppresses worker merge-queue drain when autoLandBranches is true and attaches unique wave prefix",
    {
      slots: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16 }))
      ),
      waveSeq: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ slots, waveSeq }) => {
      const def = createDefaultOpsUiState();
      const prefix = `worker-w${waveSeq}`;
      const args = buildOpsAutoDrainCmdArgs(
        def.drafts,
        slots,
        "/tmp/q.sqlite",
        true,
        prefix
      );
      expect(args).toContain("--no-drain-merge-queue");
      expect(args[args.indexOf("--prefix") + 1]).toBe(prefix);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "buildSelectiveBatchRegenCmd skips 4-minute history write and docs rebuild on non-history generated conflicts while preserving empty-path fallback",
    {
      slug: slugArb,
    },
    ({ slug }) => {
      const specConflict = buildSelectiveBatchRegenCmd(true, [
        `specs/metrics/${slug}.lion.json`,
        `packages/metrics/src/${slug}.ts`,
      ]);
      expect(specConflict).toContain("bun run extract --changed");
      expect(specConflict).not.toContain("bun run history write");
      expect(specConflict).not.toContain("bun run docs");

      const histConflict = buildSelectiveBatchRegenCmd(true, [
        `history/notes/${slug}.json`,
      ]);
      expect(histConflict).toContain("bun run history write");

      const fallback = buildSelectiveBatchRegenCmd(true, []);
      expect(fallback).toContain("bun run history write");
      expect(fallback).toContain("bun run docs");
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "prepareResearchWorktreeForRun and reconcileZombieResearchRuns self-heal foreign sibling .cache/research-worktrees branch locks",
    {
      slug: slugArb,
    },
    ({ slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-live-qa-reswt-"));
      try {
        const mainRepo = join(root, "main-repo");
        const siblingRepo = join(root, "sibling-repo");
        mkdirSync(mainRepo, { recursive: true });
        const baseSha = gitInitTempRepo(mainRepo);
        gitIn(mainRepo, [
          "worktree",
          "add",
          "-b",
          "sibling-branch",
          siblingRepo,
          "main",
        ]);

        const branchName = `research/auto/20261208-${slug}`;
        const foreignWt = join(
          siblingRepo,
          ".cache/research-worktrees",
          `20261208-${slug}`
        );
        mkdirSync(join(siblingRepo, ".cache/research-worktrees"), {
          recursive: true,
        });
        gitIn(siblingRepo, [
          "worktree",
          "add",
          "-B",
          branchName,
          foreignWt,
          baseSha,
        ]);
        writeFileSync(join(foreignWt, "wip.txt"), `wip-${slug}\n`, "utf8");

        const targetWt = join(
          mainRepo,
          ".cache/research-worktrees",
          `20261208-${slug}`
        );
        mkdirSync(join(mainRepo, ".cache/research-worktrees"), {
          recursive: true,
        });

        // Must NOT throw "already used by worktree" — auto-checkpoints & releases foreign worktree
        const prep = prepareResearchWorktreeForRun(
          mainRepo,
          targetWt,
          baseSha,
          branchName,
          slug,
          ""
        );
        expect(prep.branchName).toBe(branchName);
        expect(prep.resumed).toBe(true);
        expect(existsSync(join(targetWt, "wip.txt"))).toBe(true);
        expect(existsSync(foreignWt)).toBe(false);

        // Watchdog also discovers and cleans orphan foreign sibling research worktrees
        const secondBranch = `research/auto/20261208-wd-${slug}`;
        const secondForeignWt = join(
          siblingRepo,
          ".cache/research-worktrees",
          `20261208-wd-${slug}`
        );
        gitIn(siblingRepo, [
          "worktree",
          "add",
          "-B",
          secondBranch,
          secondForeignWt,
          baseSha,
        ]);
        const wd = reconcileZombieResearchRuns(
          mainRepo,
          undefined,
          Date.now() + 86_400_000
        );
        expect(wd.prunedWorktrees).toContain(`20261208-wd-${slug}`);
        expect(existsSync(secondForeignWt)).toBe(false);

        // Cleanup targetWt via release helper
        expect(
          releaseOrphanResearchBranchWorktree(mainRepo, branchName, targetWt)
        ).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "checkAlignmentEvalHealth and recordAndCheckOpsSelfEval deduplicate regression tasks across distinct commits while an earlier task is active",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.tryPromise(async () => {
        const root = mkdtempSync(join(tmpdir(), "lion-live-qa-dedup-"));
        const storePath = join(root, "q.sqlite");
        try {
          const h = await openSharedQueueSession(root, storePath);
          try {
            await recordIntentSignal(
              h.session,
              `s1-${slug}`,
              "wrong_intent",
              false,
              "misaligned 1"
            );
            await recordIntentSignal(
              h.session,
              `s2-${slug}`,
              "wrong_intent",
              false,
              "misaligned 2"
            );
            await recordIntentSignal(
              h.session,
              `s3-${slug}`,
              "wrong_intent",
              false,
              "misaligned 3"
            );
          } finally {
            h.close();
          }

          const a1 = await checkAlignmentEvalHealth(
            root,
            storePath,
            "aaaa1111aaaa1111",
            3,
            80,
            true
          );
          expect(a1.enqueuedAlignmentTaskId).toBe(
            "fix-alignment-regression-aaaa1111"
          );

          // Different commit SHA while first task is still active MUST NOT mint a duplicate!
          const a2 = await checkAlignmentEvalHealth(
            root,
            storePath,
            "bbbb2222bbbb2222",
            3,
            80,
            true
          );
          expect(a2.enqueuedAlignmentTaskId).toBeUndefined();

          // Self-eval regression dedup across distinct commit SHAs
          await recordAndCheckOpsSelfEval(
            root,
            storePath,
            "cccc0000",
            95,
            95,
            10,
            50,
            true,
            0
          );
          const e1 = await recordAndCheckOpsSelfEval(
            root,
            storePath,
            "cccc1111",
            80,
            95,
            10,
            50,
            true,
            0
          );
          expect(e1.enqueuedTaskId).toBe("fix-eval-regression-cccc1111");

          const e2 = await recordAndCheckOpsSelfEval(
            root,
            storePath,
            "dddd2222",
            70,
            95,
            10,
            50,
            true,
            0
          );
          expect(e2.enqueuedTaskId).toBeUndefined();

          const ro = await openSharedQueueSession(root, storePath, {
            readOnly: true,
          });
          try {
            const rows = await queryRows(ro.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?_st", "?_ts"],
            ]);
            const alignIds = rows
              .map((r) => String(r.id ?? ""))
              .filter((id) => id.startsWith("fix-alignment-regression-"));
            const evalIds = rows
              .map((r) => String(r.id ?? ""))
              .filter((id) => id.startsWith("fix-eval-regression-"));
            expect(alignIds).toHaveLength(1);
            expect(evalIds).toHaveLength(1);
          } finally {
            ro.close();
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "readResearchRunReports decodes HTML entities in run titles cleanly",
    {
      slug: slugArb,
    },
    ({ slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-live-qa-html-"));
      try {
        const runsDir = join(root, ".cache/research-runs");
        mkdirSync(runsDir, { recursive: true });
        writeFileSync(
          join(runsDir, `20261208-${slug}.json`),
          JSON.stringify({
            id: `20261208-${slug}`,
            slug,
            title: `Author on X: &quot;Formal &amp; Safe &#39;${slug}&#39; &lt;T&gt;&quot;`,
            url: `https://example.com/${slug}`,
            phase: "retrying",
            ok: false,
          }),
          "utf8"
        );
        const reports = readResearchRunReports(root);
        expect(reports).toHaveLength(1);
        expect(reports[0]?.title).toBe(
          `Author on X: "Formal & Safe '${slug}' <T>"`
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "extractTaskIdFromMergeItem strips mq-auto- and mq- prefixes plus -e<epoch> suffixes identically",
    {
      epoch: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
      slug: slugArb,
    },
    ({ epoch, slug }) => {
      const taskId = `res-${slug}-task`;
      const branch = `worker/${taskId}-e${epoch}`;
      expect(
        extractTaskIdFromMergeItem(`mq-auto-${taskId}-e${epoch}`, branch)
      ).toBe(taskId);
      expect(extractTaskIdFromMergeItem(`mq-${taskId}-e${epoch}`, branch)).toBe(
        taskId
      );
      expect(extractTaskIdFromMergeItem("", branch)).toBe(taskId);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "recoverStaleMergeQueueItems closes tasks merged via mq-auto-*, settles quarantined tasks, dismisses superseded epochs, and deduplicates duplicate regression tasks",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const root = mkdtempSync(join(tmpdir(), "lion-live-qa-rec-"));
        try {
          gitIn(root, ["init", "-b", "main"]);
          gitIn(root, ["config", "user.email", "qa@lionlang.dev"]);
          gitIn(root, ["config", "user.name", "QA"]);
          writeFileSync(join(root, "README.md"), "init\n", "utf8");
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", "init"]);
          const baseSha = gitIn(root, ["rev-parse", "HEAD"]);

          // Two active epochs for the same slug: e2 (superseded) and e3 (latest)
          const multiTask = `multi-${slug}`;
          gitIn(root, ["checkout", "-b", `worker/${multiTask}-e2`, baseSha]);
          writeFileSync(join(root, "e2.txt"), "e2\n", "utf8");
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", "e2"]);
          const e2Sha = gitIn(root, ["rev-parse", "HEAD"]);

          gitIn(root, ["checkout", "-b", `worker/${multiTask}-e3`, baseSha]);
          writeFileSync(join(root, "e3.txt"), "e3\n", "utf8");
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", "e3"]);
          const e3Sha = gitIn(root, ["rev-parse", "HEAD"]);

          // Duplicate historical alignment regression branch
          const oldAlignTask = `fix-alignment-regression-1111${slug.slice(0, 4)}`;
          const newAlignTask = `fix-alignment-regression-2222${slug.slice(0, 4)}`;
          gitIn(root, ["checkout", "-b", `worker/${oldAlignTask}-e1`, baseSha]);
          writeFileSync(join(root, "old-align.txt"), "old\n", "utf8");
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", "old align"]);
          const oldAlignSha = gitIn(root, ["rev-parse", "HEAD"]);

          gitIn(root, ["checkout", "main"]);

          const storePath = join(root, "queue.sqlite");
          const h = await openSharedQueueSession(root, storePath);
          try {
            // Task stuck in merging whose mq-auto-* item is already merged
            const autoTask = `auto-done-${slug}`;
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_001,
              id: autoTask,
              magnitude: "S",
              title: "Stuck merging after mq-auto merge",
            });
            await Effect.runPromise(
              h.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", autoTask],
                  ["quote", "Stuck merging after mq-auto merge"],
                  ["quote", "S"],
                  ["quote", "merging"],
                  1_700_000_000_001,
                ],
              ])
            );
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/${autoTask}-e2`,
              epoch: 1,
              headSha: baseSha,
              id: `mq-auto-${autoTask}-e2`,
              status: "merged",
            });

            // Legacy quarantined task (not merged -> reopened to open)
            const quarTask = `quar-${slug}`;
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_002,
              id: quarTask,
              magnitude: "S",
              title: "Legacy quarantined task",
            });
            await Effect.runPromise(
              h.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", quarTask],
                  ["quote", "Legacy quarantined task"],
                  ["quote", "S"],
                  ["quote", "quarantined"],
                  1_700_000_000_002,
                ],
              ])
            );

            // Two active epochs for multiTask (e2 should be dismissed, e3 preserved)
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_003,
              id: multiTask,
              magnitude: "S",
              title: "Multi-epoch task",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/${multiTask}-e2`,
              epoch: 1,
              headSha: e2Sha,
              id: `mq-auto-${multiTask}-e2`,
              status: "queued",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/${multiTask}-e3`,
              epoch: 3,
              headSha: e3Sha,
              id: `mq-${multiTask}-e3`,
              status: "queued",
            });

            // Two duplicate fix-alignment-regression-* tasks (newer stays open, older superseded + merge item dismissed)
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_010,
              id: oldAlignTask,
              magnitude: "M",
              title: "Old alignment regression",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/${oldAlignTask}-e1`,
              epoch: 1,
              headSha: oldAlignSha,
              id: `mq-${oldAlignTask}-e1`,
              status: "queued",
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_020,
              id: newAlignTask,
              magnitude: "M",
              title: "Newest alignment regression",
            });
          } finally {
            h.close();
          }

          await recoverStaleMergeQueueItems(root, "main", storePath, true);

          const ro = await openSharedQueueSession(root, storePath, {
            readOnly: true,
          });
          try {
            const tRows = await queryRows(ro.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"],
            ]);
            const statusOf = new Map(
              tRows.map((r) => [String(r.id ?? ""), String(r.status ?? "")])
            );
            expect(statusOf.get(`auto-done-${slug}`)).toBe("done");
            expect(statusOf.get(`quar-${slug}`)).toBe("open");
            expect(statusOf.get(oldAlignTask)).toBe("done");
            expect(statusOf.get(newAlignTask)).toBe("open");

            const mRows = await queryRows(ro.session, [
              "query",
              ["work/merge_item", "?id", "?branch", "?_b", "?_h", "?_e", "?st"],
            ]);
            const mIds = new Set(mRows.map((r) => String(r.id ?? "")));
            expect(mIds.has(`mq-auto-${multiTask}-e2`)).toBe(false);
            expect(mIds.has(`mq-${multiTask}-e3`)).toBe(true);
            expect(mIds.has(`mq-${oldAlignTask}-e1`)).toBe(false);
          } finally {
            ro.close();
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "runGitSpeculativeMergeCycle and recoverStaleMergeQueueItems automatically migrate legacy lion_work_* shadow rows into pure Lion Datalog, drop shadow tables, and drain them cleanly",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const root = mkdtempSync(join(tmpdir(), "lion-live-qa-sq-mq-"));
        try {
          gitIn(root, ["init", "-b", "main"]);
          gitIn(root, ["config", "user.email", "qa@lionlang.dev"]);
          gitIn(root, ["config", "user.name", "QA"]);
          writeFileSync(join(root, "README.md"), "init\n", "utf8");
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", "init"]);
          const baseSha = gitIn(root, ["rev-parse", "HEAD"]);

          // Legacy SQLite-only worker branch (migrated automatically into Lion Datalog on open)
          const sqTaskId = `sq-only-${slug}`;
          const sqBranch = `worker/${sqTaskId}-e1`;
          gitIn(root, ["checkout", "-b", sqBranch, baseSha]);
          writeFileSync(
            join(root, `${slug}.txt`),
            `from ${sqTaskId}\n`,
            "utf8"
          );
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", `feat: ${sqTaskId}`]);
          const sqHeadSha = gitIn(root, ["rev-parse", "HEAD"]);

          // Done historical regression task with lingering legacy merge item
          const doneRegId = `fix-alignment-regression-9999${slug.slice(0, 4)}`;
          const doneRegBranch = `worker/${doneRegId}-e1`;
          gitIn(root, ["checkout", "-b", doneRegBranch, baseSha]);
          writeFileSync(join(root, "reg.txt"), "reg\n", "utf8");
          gitIn(root, ["add", "."]);
          gitIn(root, ["commit", "-m", "reg"]);
          const doneRegSha = gitIn(root, ["rev-parse", "HEAD"]);

          gitIn(root, ["checkout", "main"]);

          const storePath = join(root, "queue.sqlite");
          // Initialize empty Datalog journal first, then seed legacy lion_work_* shadow tables
          const initH = await openSharedQueueSession(root, storePath);
          initH.close();

          const req = createRequire(import.meta.url);
          const isBun =
            typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
          const mod = req(isBun ? "bun:sqlite" : "node:sqlite") as {
            Database?: new (
              p: string
            ) => {
              exec: (s: string) => void;
              prepare: (s: string) => {
                all: () => unknown[];
                run: (...a: unknown[]) => unknown;
              };
              close: () => void;
            };
            DatabaseSync?: new (
              p: string
            ) => {
              exec: (s: string) => void;
              prepare: (s: string) => {
                all: () => unknown[];
                run: (...a: unknown[]) => unknown;
              };
              close: () => void;
            };
          };
          const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (
            p: string
          ) => {
            close: () => void;
            exec: (s: string) => void;
            prepare: (s: string) => {
              all: () => unknown[];
              run: (...a: unknown[]) => unknown;
            };
          };
          const legacyDb = new Ctor(storePath);
          try {
            legacyDb.exec(
              "CREATE TABLE IF NOT EXISTS lion_work_tasks (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, magnitude TEXT NOT NULL DEFAULT 'S', status TEXT NOT NULL DEFAULT 'open', created_at_ms INTEGER NOT NULL, blocked_by_json TEXT NOT NULL DEFAULT '[]', expedited INTEGER NOT NULL DEFAULT 0, expedited_at_ms INTEGER NOT NULL DEFAULT 0, origin_kind TEXT NOT NULL DEFAULT 'human', origin_ref TEXT NOT NULL DEFAULT '', enqueued_by TEXT NOT NULL DEFAULT '', rationale TEXT NOT NULL DEFAULT '', goal_id TEXT NOT NULL DEFAULT 'aligned-autonomy-100', updated_at_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS lion_work_leases (task_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, epoch INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, branch TEXT NOT NULL DEFAULT '', pid INTEGER NOT NULL DEFAULT 0, phase TEXT NOT NULL DEFAULT 'running', heartbeat_at_ms INTEGER NOT NULL, scope_locks_json TEXT NOT NULL DEFAULT '[]'); CREATE TABLE IF NOT EXISTS lion_work_merge_items (item_id TEXT PRIMARY KEY, task_id TEXT NOT NULL DEFAULT '', branch TEXT NOT NULL, base_sha TEXT NOT NULL, head_sha TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'queued', reason TEXT NOT NULL DEFAULT '', updated_at_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS lion_work_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
            );
            legacyDb
              .prepare(
                "INSERT INTO lion_work_tasks (task_id, title, magnitude, status, created_at_ms, updated_at_ms) VALUES (?, ?, 'S', 'merging', 1700000000001, 1700000000001)"
              )
              .run(sqTaskId, "Legacy SQLite worker task");
            legacyDb
              .prepare(
                "INSERT INTO lion_work_merge_items (item_id, task_id, branch, base_sha, head_sha, epoch, status, updated_at_ms) VALUES (?, ?, ?, ?, ?, 1, 'queued', 1700000000001)"
              )
              .run(`mq-${sqTaskId}-e1`, sqTaskId, sqBranch, baseSha, sqHeadSha);
            legacyDb
              .prepare(
                "INSERT INTO lion_work_tasks (task_id, title, magnitude, status, created_at_ms, updated_at_ms) VALUES (?, ?, 'M', 'done', 1700000000002, 1700000000002)"
              )
              .run(doneRegId, "Already superseded regression task");
            legacyDb
              .prepare(
                "INSERT INTO lion_work_merge_items (item_id, task_id, branch, base_sha, head_sha, epoch, status, updated_at_ms) VALUES (?, ?, ?, ?, ?, 1, 'queued', 1700000000002)"
              )
              .run(
                `mq-${doneRegId}-e1`,
                doneRegId,
                doneRegBranch,
                baseSha,
                doneRegSha
              );
          } finally {
            legacyDb.close();
          }

          const rep = await runGitSpeculativeMergeCycle({
            autoPush: false,
            autoResolveConflicts: false,
            drainAll: true,
            noDefaultValidate: true,
            refreshProbes: false,
            regenCmd: "",
            repoRoot: root,
            storePath,
            targetBranch: "main",
          });

          // Legacy SQLite worker branch was migrated into Lion Datalog and merged into main; done regression item dismissed
          expect(rep.cycle.merged.map((m) => m.branch)).toContain(sqBranch);
          expect(rep.cycle.merged.map((m) => m.branch)).not.toContain(
            doneRegBranch
          );

          // Verify 0 legacy lion_work_* tables remain and Lion Datalog has the authoritative terminal state
          const checkDb = new Ctor(storePath);
          try {
            const remTables = checkDb
              .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'lion_work_%'"
              )
              .all();
            expect(remTables).toEqual([]);
          } finally {
            checkDb.close();
          }

          const ro = await openSharedQueueSession(root, storePath, {
            readOnly: true,
          });
          try {
            const tRows = await queryRows(ro.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"],
            ]);
            const taskSt = new Map(
              tRows.map((t) => [String(t.id ?? ""), String(t.status ?? "")])
            );
            expect(taskSt.get(sqTaskId)).toBe("done");
            const mRows = await queryRows(ro.session, [
              "query",
              ["work/merge_item", "?id", "?_b", "?_ba", "?_h", "?_e", "?_s"],
            ]);
            const remainingIds = new Set(mRows.map((m) => String(m.id ?? "")));
            expect(remainingIds.has(`mq-${doneRegId}-e1`)).toBe(false);
          } finally {
            ro.close();
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "advanceTargetRefCas advances a clean checked-out main and refuses any dirty tracked file, research/inbox.json included (runtime inbox state lives outside git)",
    {
      slug: slugArb,
    },
    ({ slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-live-qa-cas-inbox-"));
      try {
        gitIn(root, ["init", "-b", "main"]);
        gitIn(root, ["config", "user.email", "qa@lionlang.dev"]);
        gitIn(root, ["config", "user.name", "QA"]);
        mkdirSync(join(root, "research"), { recursive: true });
        writeFileSync(
          join(root, "research/inbox.json"),
          '{"items":[]}\n',
          "utf8"
        );
        writeFileSync(join(root, "README.md"), "init\n", "utf8");
        gitIn(root, ["add", "."]);
        gitIn(root, ["commit", "-m", "init"]);
        const baseSha = gitIn(root, ["rev-parse", "HEAD"]);

        gitIn(root, ["checkout", "-b", `worker/${slug}-e1`, baseSha]);
        writeFileSync(join(root, `${slug}.txt`), "hello\n", "utf8");
        gitIn(root, ["add", "."]);
        gitIn(root, ["commit", "-m", "feature"]);
        const featSha = gitIn(root, ["rev-parse", "HEAD"]);
        gitIn(root, ["checkout", "main"]);

        // A dirty research/inbox.json gets no exception: runtime inbox state never lives in the tracked seed
        writeFileSync(
          join(root, "research/inbox.json"),
          `{"items":[{"id":"${slug}","status":"running"}]}\n`,
          "utf8"
        );
        expect(() =>
          advanceTargetRefCas(root, "main", featSha, baseSha)
        ).toThrow("Refusing CAS update-ref");
        expect(gitIn(root, ["rev-parse", "main"])).toBe(baseSha);
        gitIn(root, ["checkout", "--", "research/inbox.json"]);

        // A clean checked-out main advances and is synced to the new tip
        advanceTargetRefCas(root, "main", featSha, baseSha);
        expect(gitIn(root, ["rev-parse", "main"])).toBe(featSha);
        expect(readFileSync(join(root, `${slug}.txt`), "utf8")).toBe("hello\n");

        // Any other dirty tracked file MUST still fail closed
        gitIn(root, ["checkout", "-b", `worker/${slug}-e2`, featSha]);
        writeFileSync(join(root, `${slug}-2.txt`), "second\n", "utf8");
        gitIn(root, ["add", "."]);
        gitIn(root, ["commit", "-m", "second"]);
        const secondSha = gitIn(root, ["rev-parse", "HEAD"]);
        gitIn(root, ["checkout", "main"]);
        writeFileSync(join(root, "README.md"), "dirty-handwritten\n", "utf8");
        expect(() =>
          advanceTargetRefCas(root, "main", secondSha, featSha)
        ).toThrow("Refusing CAS update-ref");
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 5 } }
  );

  it("verifies all 10 live-QA resilience Lion formal proofs and TLA+ checks", () => {
    const checks = runOpsFormalVerification();
    for (const reqName of [
      "live_qa:auto_land_suppresses_worker_merge_drain",
      "live_qa:regression_dedup_prevents_duplicates",
      "live_qa:superseded_orphan_never_queued",
      "live_qa:selective_regen_skips_history_write",
      "live_qa:foreign_research_wt_spares_live_owners",
      "live_qa:live_heartbeat_prevents_merge_lock_steal",
      "live_qa:comprehensiveness_all_six_classes",
      "tla:live_qa_single_merger_and_bounded_reg_tasks",
      "tla:live_qa_stale_lock_steal_bug_caught",
      "tla:live_qa_research_recovers_and_finishes",
    ]) {
      expect(
        checks.some((c) => c.name === reqName && c.holds && c.valid),
        `missing or failing proof: ${reqName}`
      ).toBe(true);
    }
  });
});
