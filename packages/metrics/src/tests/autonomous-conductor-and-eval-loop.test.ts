import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { parseWorkerArgs } from "../../worker.ts";
import {
  evaluateOpsHotReloadTick,
  inspectCheckoutUpgradeState,
  tryAutoFastForwardCheckout,
} from "../hot-reload.ts";
import { acquireSharedWriteLock as mcpAcquireWriteLock } from "../mcp-repo.ts";
import { gitExec, resolveGitSha } from "../merge-queue-cli.ts";
import {
  isResearchRunCoveredOnTarget,
  pruneMergedResearchBranches,
  recoverStaleMergeQueueItems,
} from "../merge-queue-recovery.ts";
import {
  loadOpsEvalStatus,
  readOpsConductorStatus,
  recordAndCheckOpsSelfEval,
  releaseOpsConductorLease,
  tryAcquireOrRenewOpsConductor,
} from "../ops-conductor.ts";
import {
  canAcquireConductorLease,
  detectEvalRegression,
  isAllowedOpsAction,
  shouldAutoFastForwardCheckout,
  shouldRunConductorAutonomy,
  shouldRunScheduledSelfEval,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import { autoIntegratePendingResearchBranches } from "../ops-server-helpers.ts";
import {
  clearOpsBranchCache,
  collectOpsSnapshot,
  readOpsBranches,
} from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import {
  acquireSharedWriteLock as queueAcquireWriteLock,
  withSharedQueueRetry,
} from "../queue-cli.ts";
import { enqueueMergeItem, queryRows } from "../work-queue.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const gitCommitFile = (
  cwd: string,
  relPath: string,
  content: string,
  msg: string
): string => {
  const full = join(cwd, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
  expect(gitExec(cwd, ["add", relPath]).ok).toBe(true);
  expect(gitExec(cwd, ["commit", "--no-verify", "-m", msg]).ok).toBe(true);
  return resolveGitSha(cwd, "HEAD");
};

const initGitRepo = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  expect(gitExec(dir, ["init", "-b", "main"]).ok).toBe(true);
  expect(gitExec(dir, ["config", "user.email", "test@lionlang.dev"]).ok).toBe(
    true
  );
  expect(gitExec(dir, ["config", "user.name", "Lion Test"]).ok).toBe(true);
  gitCommitFile(dir, "README.md", "# Lion test repo\n", "init");
  return dir;
};

describe("autonomous conductor, git-ref auto-ff, worker auto-push & self-eval loop", () => {
  it.prop(
    "canAcquireConductorLease and shouldRunConductorAutonomy enforce single-active-conductor mutual exclusion",
    [
      intBetween(0, 50_000),
      Schema.Boolean,
      intBetween(0, 100_000),
      intBetween(0, 100_000),
      intBetween(1, 50_000),
      Schema.Boolean,
      Schema.Boolean,
    ],
    ([
      ownerPid,
      ownerAlive,
      nowMs,
      expiresAtMs,
      selfPid,
      forceTakeover,
      passiveMirror,
    ]) => {
      const canAcquire = canAcquireConductorLease(
        ownerPid,
        ownerAlive,
        nowMs,
        expiresAtMs,
        selfPid,
        forceTakeover
      );
      if (
        ownerPid > 0 &&
        ownerPid !== selfPid &&
        ownerAlive &&
        nowMs < expiresAtMs &&
        !forceTakeover
      ) {
        expect(canAcquire).toBe(false);
      }
      if (
        forceTakeover ||
        ownerPid <= 0 ||
        ownerPid === selfPid ||
        !ownerAlive ||
        nowMs >= expiresAtMs
      ) {
        expect(canAcquire).toBe(true);
      }

      const runAuto = shouldRunConductorAutonomy(canAcquire, passiveMirror);
      if (passiveMirror || !canAcquire) {
        expect(runAuto).toBe(false);
      } else {
        expect(runAuto).toBe(true);
      }
    }
  );

  it.prop(
    "shouldAutoFastForwardCheckout fails closed unless enabled, on main, clean tree, fast-forwardable, and activeChildren <= 0",
    [
      Schema.Boolean,
      Schema.Boolean,
      Schema.Boolean,
      Schema.Boolean,
      intBetween(0, 10),
    ],
    ([enabled, isMain, isClean, canFf, activeChildren]) => {
      const allowed = shouldAutoFastForwardCheckout(
        enabled,
        isMain,
        isClean,
        canFf,
        activeChildren
      );
      if (!(enabled && isMain && isClean && canFf) || activeChildren > 0) {
        expect(allowed).toBe(false);
      } else {
        expect(allowed).toBe(true);
      }
    }
  );

  it.prop(
    "shouldRunScheduledSelfEval and detectEvalRegression enforce change-gated scheduling and tolerance soundness",
    [
      intBetween(0, 120),
      intBetween(0, 3),
      Schema.Boolean,
      intBetween(0, 8_000_000),
      intBetween(0, 10_000),
      intBetween(0, 10_000),
      intBetween(0, 500),
    ],
    ([
      intervalMin,
      runningCount,
      headChanged,
      elapsedMs,
      prevBps,
      currBps,
      tolBps,
    ]) => {
      const runEval = shouldRunScheduledSelfEval(
        intervalMin,
        runningCount,
        headChanged,
        elapsedMs
      );
      if (
        intervalMin <= 0 ||
        runningCount > 0 ||
        !headChanged ||
        elapsedMs < intervalMin * 60_000
      ) {
        expect(runEval).toBe(false);
      } else {
        expect(runEval).toBe(true);
      }

      const regressed = detectEvalRegression(prevBps, currBps, tolBps);
      if (prevBps <= 0 || currBps >= prevBps || currBps + tolBps >= prevBps) {
        expect(regressed).toBe(false);
      } else {
        expect(regressed).toBe(true);
      }
    }
  );

  it.prop(
    "parseWorkerArgs defaults autoPush=true for real drains and honors --no-auto-push opt-out",
    [slugArb, Schema.Boolean],
    ([runSlug, disablePush]) => {
      const argv = ["--drain-merge-queue", "--prefix", runSlug];
      if (disablePush) {
        argv.push("--no-auto-push");
      }
      const parsed = parseWorkerArgs(argv);
      expect(parsed.drainMergeQueue).toBe(true);
      expect(parsed.autoPush).toBe(!disablePush);
      expect(parsed.unknownFlags).toEqual([]);
    }
  );

  it("unifies cross-process .write.lock between mcp-repo and queue-cli and enforces real-PID conductor mutual exclusion, Take Control handover, and dead-PID failover", async () => {
    expect(mcpAcquireWriteLock).toBe(queueAcquireWriteLock);
    expect(isAllowedOpsAction("take-conductor")).toBe(true);
    expect(isAllowedOpsAction("run-self-eval")).toBe(true);

    const dir = initGitRepo("lion-conductor-lease-");
    const storePath = join(dir, ".cache/project-db.sqlite");
    const sleeper = spawn("bun", ["-e", "setTimeout(() => {}, 20000)"], {
      stdio: "ignore",
    });
    const otherPid = sleeper.pid ?? 0;
    expect(otherPid).toBeGreaterThan(0);

    try {
      const otherAcq = tryAcquireOrRenewOpsConductor(
        dir,
        storePath,
        otherPid,
        3040,
        false
      );
      expect(otherAcq.isConductor).toBe(true);
      expect(otherAcq.ownerPid).toBe(otherPid);

      // Second live PID cannot steal active unexpired lease without forceTakeover
      const blocked = tryAcquireOrRenewOpsConductor(
        dir,
        storePath,
        process.pid,
        3041,
        false
      );
      expect(blocked.isConductor).toBe(false);
      expect(blocked.ownerPid).toBe(otherPid);
      expect(blocked.ownerAlive).toBe(true);

      // Explicit Take Control hands over immediately
      const taken = tryAcquireOrRenewOpsConductor(
        dir,
        storePath,
        process.pid,
        3041,
        true
      );
      expect(taken.isConductor).toBe(true);
      expect(taken.tookOver).toBe(true);
      expect(taken.ownerPid).toBe(process.pid);

      // Hand back to otherPid, then kill otherPid to test real dead-PID failover
      tryAcquireOrRenewOpsConductor(dir, storePath, otherPid, 3040, true);
      sleeper.kill("SIGKILL");
      await new Promise<void>((resolve) => {
        sleeper.once("exit", () => resolve());
      });

      const failover = tryAcquireOrRenewOpsConductor(
        dir,
        storePath,
        process.pid,
        3041,
        false
      );
      expect(failover.isConductor).toBe(true);
      expect(failover.tookOver).toBe(true);
      expect(failover.ownerPid).toBe(process.pid);

      expect(releaseOpsConductorLease(dir, storePath, process.pid)).toBe(true);
      const afterRelease = readOpsConductorStatus(dir, storePath, process.pid);
      expect(afterRelease.isConductor).toBe(false);
      expect(afterRelease.ownerPid).toBe(0);
    } finally {
      try {
        sleeper.kill("SIGKILL");
      } catch {
        // already exited
      }
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("auto-fast-forwards clean main checkouts on detached update-ref drift and refuses dirty, untracked, non-main, or active-child checkouts", () => {
    const dir = initGitRepo("lion-auto-ff-");
    try {
      const bootSha = resolveGitSha(dir, "HEAD");

      // Create a detached commit advancing refs/heads/main without touching working tree (exact detached-worktree merge-queue scenario!)
      expect(gitExec(dir, ["checkout", "--detach", bootSha]).ok).toBe(true);
      const nextSha = gitCommitFile(
        dir,
        "upgraded.txt",
        "v2\n",
        "detached advance"
      );
      expect(gitExec(dir, ["checkout", "main"]).ok).toBe(true);
      // Now simulate detached merge-queue running `git update-ref refs/heads/main nextSha`
      expect(gitExec(dir, ["update-ref", "refs/heads/main", nextSha]).ok).toBe(
        true
      );

      // 1. Refuse when activeChildren > 0
      const blockedChild = tryAutoFastForwardCheckout(
        dir,
        "main",
        1,
        true,
        bootSha
      );
      expect(blockedChild.upgraded).toBe(false);

      // 2. Refuse when an untracked file exists (protects human WIP!)
      writeFileSync(join(dir, "human-wip.txt"), "do not clobber\n", "utf8");
      const blockedUntracked = tryAutoFastForwardCheckout(
        dir,
        "main",
        0,
        true,
        bootSha
      );
      expect(blockedUntracked.upgraded).toBe(false);
      rmSync(join(dir, "human-wip.txt"), { force: true });

      // 3. Refuse when a tracked file has local edits vs bootSha
      writeFileSync(join(dir, "README.md"), "# dirty local edit\n", "utf8");
      const blockedDirty = tryAutoFastForwardCheckout(
        dir,
        "main",
        0,
        true,
        bootSha
      );
      expect(blockedDirty.upgraded).toBe(false);
      writeFileSync(join(dir, "README.md"), "# Lion test repo\n", "utf8");

      // 4. Clean working tree matching bootSha syncs cleanly via sync-updated-ref!
      const state = inspectCheckoutUpgradeState(dir, "main", bootSha);
      expect(state.canFastForward).toBe(true);
      expect(state.mode).toBe("sync-updated-ref");

      const upgraded = tryAutoFastForwardCheckout(
        dir,
        "main",
        0,
        true,
        bootSha
      );
      expect(upgraded.upgraded).toBe(true);
      expect(upgraded.reason).toBe("sync-updated-ref");
      expect(existsSync(join(dir, "upgraded.txt"))).toBe(true);
      expect(readFileSync(join(dir, "upgraded.txt"), "utf8")).toBe("v2\n");

      // 5. Non-main feature branch always refused
      expect(gitExec(dir, ["checkout", "-b", "worker/feat-1"]).ok).toBe(true);
      const nonMain = inspectCheckoutUpgradeState(dir, "main", nextSha);
      expect(nonMain.isMainCheckout).toBe(false);
      expect(nonMain.canFastForward).toBe(false);

      // 6. evaluateOpsHotReloadTick reports no reload when unchanged
      const tick = evaluateOpsHotReloadTick(dir, "fp", nextSha, 0, true, false);
      expect(tick.shouldReload).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("auto-dismisses dead phantom rejected merge items and supersedes already-covered research branches", async () => {
    const dir = initGitRepo("lion-rejected-hygiene-");
    const storePath = join(dir, ".cache/project-db.sqlite");
    try {
      const baseSha = resolveGitSha(dir, "main");

      // Create a research branch whose report.md is already landed on main
      expect(
        gitExec(dir, ["checkout", "-b", "research/auto/20261205-covered-topic"])
          .ok
      ).toBe(true);
      const resSha = gitCommitFile(
        dir,
        "research/runs/covered-topic/report.md",
        "# Covered report\n",
        "research branch commit"
      );
      expect(gitExec(dir, ["checkout", "main"]).ok).toBe(true);
      gitCommitFile(
        dir,
        "research/runs/covered-topic/report.md",
        "# Covered report on main\n",
        "landed via separate commit"
      );

      expect(
        isResearchRunCoveredOnTarget(
          dir,
          "main",
          "research/auto/20261205-covered-topic"
        )
      ).toBe(true);

      await withSharedQueueRetry(dir, storePath, async (h) => {
        await enqueueMergeItem(h.session, {
          baseSha,
          branch: "worker/resolve-ok-phantom-e1",
          epoch: 1,
          headSha: baseSha,
          id: "mq-phantom-1",
          status: "rejected",
        });
        await enqueueMergeItem(h.session, {
          baseSha,
          branch: "research/auto/20261205-covered-topic",
          epoch: 1,
          headSha: resSha,
          id: "mq-res-covered-1",
          status: "queued",
        });
      });

      const rec = await recoverStaleMergeQueueItems(
        dir,
        "main",
        storePath,
        true
      );
      expect(rec.prunedPhantoms).toContain("mq-phantom-1");
      expect(rec.supersededMerged).toContain("mq-res-covered-1");
      expect(rec.prunedBranches).toContain(
        "research/auto/20261205-covered-topic"
      );

      // Follow-up research run on an existing slug (report.md already present at merge-base + new notes file)
      // MUST NOT be falsely marked covered or pruned before merging!
      expect(
        gitExec(dir, ["checkout", "-b", "research/auto/20261206-covered-topic"])
          .ok
      ).toBe(true);
      gitCommitFile(
        dir,
        "research/notes/20261206-followup.json",
        '{"followup": true}\n',
        "docs(research): follow-up deep dive (12/12 gates)"
      );
      expect(gitExec(dir, ["checkout", "main"]).ok).toBe(true);
      expect(
        isResearchRunCoveredOnTarget(
          dir,
          "main",
          "research/auto/20261206-covered-topic"
        )
      ).toBe(false);
      expect(pruneMergedResearchBranches(dir, "main")).toEqual([]);
      clearOpsBranchCache();
      const pendingOverview = readOpsBranches(dir, [], []);
      expect(pendingOverview.researchBranches).toContain(
        "research/auto/20261206-covered-topic"
      );

      // Once actually merged into main, readOpsBranches hides the 0-ahead branch and pruneMergedResearchBranches deletes it.
      expect(
        gitExec(dir, [
          "merge",
          "--no-ff",
          "-m",
          "merge followup",
          "research/auto/20261206-covered-topic",
        ]).ok
      ).toBe(true);
      clearOpsBranchCache();
      const mergedOverview = readOpsBranches(dir, [], []);
      expect(mergedOverview.researchBranches).not.toContain(
        "research/auto/20261206-covered-topic"
      );
      expect(pruneMergedResearchBranches(dir, "main")).toContain(
        "research/auto/20261206-covered-topic"
      );

      // Stranded unmerged 12/12 research branch is automatically enqueued by Mission Control conductor helper.
      expect(
        gitExec(dir, [
          "checkout",
          "-b",
          "research/auto/20261206-stranded-verified",
        ]).ok
      ).toBe(true);
      gitCommitFile(
        dir,
        "research/runs/stranded-verified/report.md",
        "# Stranded verified report\n",
        "docs(research): autonomous deep dive on stranded-verified (12/12 gates)"
      );
      expect(gitExec(dir, ["checkout", "main"]).ok).toBe(true);
      clearOpsBranchCache();
      const snapBefore = await collectOpsSnapshot({
        includeRoadmap: false,
        processes: [],
        repoRoot: dir,
        storePath,
      });
      const changed = await autoIntegratePendingResearchBranches(
        dir,
        storePath,
        snapBefore,
        true
      );
      expect(changed).toBe(true);
      const afterRows = await withSharedQueueRetry(
        dir,
        storePath,
        async (h) =>
          await queryRows(h.session, [
            "query",
            [
              "work/merge_item",
              "?id",
              "?branch",
              "?base",
              "?head",
              "?epoch",
              "?status",
            ],
          ])
      );
      expect(
        afterRows.some(
          (r) =>
            String(r.branch) === "research/auto/20261206-stranded-verified" &&
            String(r.status) === "queued"
        )
      ).toBe(true);

      const rows = await withSharedQueueRetry(
        dir,
        storePath,
        async (h) =>
          await queryRows(h.session, [
            "query",
            [
              "work/merge_item",
              "?id",
              "?branch",
              "?base",
              "?head",
              "?epoch",
              "?status",
            ],
          ])
      );
      const byId = new Map(rows.map((r) => [String(r.id), String(r.status)]));
      expect(byId.has("mq-phantom-1")).toBe(false);
      expect(byId.get("mq-res-covered-1")).toBe("merged");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("caches git branch overview scans with ref-signature invalidation and auto-enqueues deduplicated regression tasks on self-eval score drops", async () => {
    const dir = initGitRepo("lion-cache-self-eval-");
    const storePath = join(dir, ".cache/project-db.sqlite");
    try {
      clearOpsBranchCache();
      expect(gitExec(dir, ["checkout", "-b", "worker/cache-a-e1"]).ok).toBe(
        true
      );
      gitCommitFile(dir, "a.txt", "a\n", "commit a");
      expect(gitExec(dir, ["checkout", "main"]).ok).toBe(true);

      const first = readOpsBranches(dir, [], []);
      const second = readOpsBranches(dir, [], []);
      expect(first.workerBranches).toEqual(["worker/cache-a-e1"]);
      expect(second).toBe(first); // exact cached object reference hit

      // Create a second branch — ref signature invalidates immediately
      expect(gitExec(dir, ["checkout", "-b", "worker/cache-b-e1"]).ok).toBe(
        true
      );
      gitCommitFile(dir, "b.txt", "b\n", "commit b");
      expect(gitExec(dir, ["checkout", "main"]).ok).toBe(true);

      const third = readOpsBranches(dir, [], []);
      expect(third).not.toBe(first);
      expect(third.workerBranches).toContain("worker/cache-a-e1");
      expect(third.workerBranches).toContain("worker/cache-b-e1");

      // Self-eval history + regression auto-enqueue + dedup
      const e1 = await recordAndCheckOpsSelfEval(
        dir,
        storePath,
        "aaaa11112222",
        97.0,
        95.0,
        20,
        50,
        true
      );
      expect(e1.regressionDetected).toBe(false);
      expect(e1.enqueuedTaskId).toBeUndefined();

      // Within 50 bps tolerance -> still healthy
      const e2 = await recordAndCheckOpsSelfEval(
        dir,
        storePath,
        "bbbb11112222",
        96.7,
        94.8,
        20,
        50,
        true
      );
      expect(e2.regressionDetected).toBe(false);

      // Significant drop (> 50 bps) -> regression detected + work/task auto-enqueued
      const e3 = await recordAndCheckOpsSelfEval(
        dir,
        storePath,
        "cccc99998888",
        93.5,
        94.8,
        20,
        50,
        true
      );
      expect(e3.regressionDetected).toBe(true);
      expect(e3.enqueuedTaskId).toBe("fix-eval-regression-cccc9999");

      // Duplicate check for same headSha does not create duplicate work/task rows
      await recordAndCheckOpsSelfEval(
        dir,
        storePath,
        "cccc99998888",
        93.5,
        94.8,
        20,
        50,
        true
      );
      const tasks = await withSharedQueueRetry(
        dir,
        storePath,
        async (h) =>
          await queryRows(h.session, [
            "query",
            ["work/task", "?id", "?title", "?mag", "?status", "?created"],
          ])
      );
      const regTasks = tasks.filter(
        (t) => String(t.id) === "fix-eval-regression-cccc9999"
      );
      expect(regTasks).toHaveLength(1);

      const status = loadOpsEvalStatus(dir, storePath);
      expect(status.totalRuns).toBe(4);
      expect(status.regressionsDetected).toBe(1);
      expect(status.latest?.headSha).toBe("cccc99998888");
    } finally {
      clearOpsBranchCache();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("starts Mission Control in passiveMirror mode, renders Mirror + Take Control + Self-Eval UI with zero verifyUiTree violations, and promotes via take-conductor", async () => {
    const dir = initGitRepo("lion-ops-mirror-");
    const storePath = join(dir, ".cache/project-db.sqlite");
    const srv = await startOpsServer({
      authToken: "test-mirror-token",
      passiveMirror: true,
      pollIntervalMs: 0,
      port: 0,
      repoRoot: dir,
      storePath,
    });

    try {
      const snapRes = await fetch(`${srv.url}/api/ops/snapshot`, {
        headers: { Authorization: "Bearer test-mirror-token" },
      });
      expect(snapRes.status).toBe(200);
      const snap = (await snapRes.json()) as Awaited<
        ReturnType<typeof collectOpsSnapshot>
      >;
      expect(snap.conductor?.isConductor).toBe(false);

      // Verify all 7 tabs pass Lion verifyUiTree in Mirror mode
      const baseState = createDefaultOpsUiState();
      const tabs = [
        "overview",
        "queue",
        "workers",
        "researchers",
        "board",
        "merge",
        "proofs",
      ] as const;
      for (const tab of tabs) {
        const tree = buildOpsDashboardUi(
          snap,
          { ...baseState, activeTab: tab },
          [],
          process.cwd()
        );
        const lint = await Effect.runPromise(verifyUiTree(tree));
        expect(lint.violations).toEqual([]);
        if (tab === "overview") {
          expect(JSON.stringify(tree)).toContain("ops-take-conductor-btn");
          expect(JSON.stringify(tree)).toContain("Take Control");
        }
        if (tab === "proofs") {
          expect(JSON.stringify(tree)).toContain("ops-self-eval-card");
          expect(JSON.stringify(tree)).not.toContain('"type":"run-self-eval"');
        }
      }

      // Click Take Control -> acquires conductor lease
      const takeRes = await fetch(`${srv.url}/api/ops/action`, {
        body: JSON.stringify({ action: { type: "take-conductor" } }),
        headers: {
          Authorization: "Bearer test-mirror-token",
          "Content-Type": "application/json",
          "X-Lion-Ops": "1",
        },
        method: "POST",
      });
      expect(takeRes.status).toBe(200);
      const snapAfterRes = await fetch(`${srv.url}/api/ops/snapshot`, {
        headers: { Authorization: "Bearer test-mirror-token" },
      });
      const snapAfter = (await snapAfterRes.json()) as Awaited<
        ReturnType<typeof collectOpsSnapshot>
      >;
      expect(snapAfter.conductor?.isConductor).toBe(true);
    } finally {
      await srv.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("verifies all 104 Lion formal proofs and TLA+ models including conductor mutual exclusion, git-ref auto-ff, and self-eval regression loop", () => {
    const checks = runOpsFormalVerification(process.cwd());
    expect(checks.length).toBeGreaterThanOrEqual(104);
    for (const c of checks) {
      expect(c.holds, `proof ${c.name} holds`).toBe(true);
      expect(c.valid, `proof ${c.name} proof/valid?`).toBe(true);
    }
    const names = new Set(checks.map((c) => c.name));
    for (const required of [
      "conductor_single_active_lease",
      "auto_ff_clean_main_guard",
      "self_eval_change_and_interval_guard",
      "eval_regression_tolerance_sound",
      "ops_conductor_mutual_exclusion_safety",
      "ops_conductor_dual_active_bug_caught",
      "ops_conductor_failover_liveness",
      "git_ref_auto_ff_safety",
      "git_ref_dirty_ff_bug_caught",
      "self_eval_regression_loop_liveness",
    ]) {
      expect(names.has(required), `missing formal check ${required}`).toBe(
        true
      );
    }
  });
});
