import { execFileSync } from "node:child_process";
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
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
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
import { queryRows } from "../work-queue.ts";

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
