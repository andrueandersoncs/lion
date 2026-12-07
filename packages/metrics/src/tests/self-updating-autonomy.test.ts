import {
  existsSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { parseOpsArgs } from "../../ops.ts";
import { parseWorkerArgs } from "../../worker.ts";
import {
  computeCodeFingerprint,
  evaluateOpsHotReloadTick,
  loadOrPreserveOpsToken,
  loadPersistedOpsAutonomy,
  OPS_WATCHED_PATHS,
  savePersistedOpsAutonomy,
} from "../hot-reload.ts";
import {
  gitExec,
  resolveGitSha,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import {
  acquireMergeQueueLock,
  inspectBranchState,
  normalizeBranchSlug,
  releaseMergeQueueLock,
} from "../merge-queue-recovery.ts";
import {
  HOT_RELOAD_EXIT_CODE,
  shouldAdvanceWorkClock,
  shouldPauseConductorSpawnsForHotReload,
  shouldTriggerHotReload,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import { formatNoPlannedResearchLeadError } from "../research-runner.ts";
import { enqueueMergeItem, enqueueWorkTask, queryRows } from "../work-queue.ts";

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
  writeFileSync(join(cwd, relPath), content, "utf8");
  expect(gitExec(cwd, ["add", relPath]).ok).toBe(true);
  expect(gitExec(cwd, ["commit", "--no-verify", "-m", msg]).ok).toBe(true);
  return resolveGitSha(cwd, "HEAD");
};

const initTempRepoWithOrigin = (
  prefix: string
): { readonly bareDir: string; readonly repoDir: string } => {
  const base = mkdtempSync(join(tmpdir(), prefix));
  const bareDir = join(base, "origin.git");
  const repoDir = join(base, "repo");
  expect(gitExec(base, ["init", "--bare", bareDir]).ok).toBe(true);
  expect(gitExec(base, ["init", "-b", "main", repoDir]).ok).toBe(true);
  expect(
    gitExec(repoDir, ["config", "user.email", "test@lionlang.dev"]).ok
  ).toBe(true);
  expect(gitExec(repoDir, ["config", "user.name", "Lion Test"]).ok).toBe(true);
  gitCommitFile(repoDir, "README.md", "# test\n", "init");
  expect(gitExec(repoDir, ["remote", "add", "origin", bareDir]).ok).toBe(true);
  expect(gitExec(repoDir, ["push", "-u", "origin", "main"]).ok).toBe(true);
  return { bareDir, repoDir };
};

describe("Self-updating autonomy, CPU-spin elimination, and crash-safe merge recovery", () => {
  it.prop(
    "kernel hot-reload and clock-advance guards, CLI flags, and branch slug normalization satisfy universal invariants",
    {
      active: intBetween(0, 5),
      alreadyAdv: Arbitrary.schema(Schema.Boolean),
      changed: Arbitrary.schema(Schema.Boolean),
      crashCount: intBetween(0, 5),
      elapsed: intBetween(0, 60_000),
      enabled: Arbitrary.schema(Schema.Boolean),
      hasExpired: Arbitrary.schema(Schema.Boolean),
      maxCrashes: intBetween(1, 5),
      sigChanged: Arbitrary.schema(Schema.Boolean),
      slug: slugArb,
    },
    ({
      active,
      alreadyAdv,
      changed,
      crashCount,
      elapsed,
      enabled,
      hasExpired,
      maxCrashes,
      sigChanged,
      slug,
    }) => {
      expect(HOT_RELOAD_EXIT_CODE).toBe(75);
      const reload = shouldTriggerHotReload(
        enabled,
        changed,
        active,
        crashCount,
        maxCrashes
      );
      expect(reload).toBe(
        enabled && changed && active === 0 && crashCount < maxCrashes
      );
      if (active > 0 || !enabled || !changed || crashCount >= maxCrashes) {
        expect(reload).toBe(false);
      }

      const advance = shouldAdvanceWorkClock(
        hasExpired,
        elapsed,
        30_000,
        alreadyAdv,
        sigChanged
      );
      if (!hasExpired) {
        expect(advance).toBe(false);
      }
      if (alreadyAdv && !sigChanged && elapsed < 30_000) {
        expect(advance).toBe(false);
      }

      expect(normalizeBranchSlug(`worker/${slug}-e2`)).toBe(slug);
      expect(normalizeBranchSlug(`research/auto/${slug}`)).toBe(slug);
      expect(normalizeBranchSlug(`worker/reconcile-${slug}-r1-e1`)).toBe(slug);
      expect(normalizeBranchSlug(`reconcile-${slug}-r2`)).toBe(slug);

      const opsArgs = parseOpsArgs(["--no-hot-reload", "--port", "3055"]);
      expect(opsArgs.noHotReload).toBe(true);
      expect(opsArgs.unknownFlags).toEqual([]);

      const workerArgs = parseWorkerArgs(["--watch", "--no-hot-reload"]);
      expect(workerArgs.watch).toBe(true);
      expect(workerArgs.noHotReload).toBe(true);
      expect(workerArgs.unknownFlags).toEqual([]);

      const mqArgs = parseMergeQueueArgs(["--drain-all", "--auto-push"]);
      expect(mqArgs.autoPush).toBe(true);
      expect(mqArgs.unknownFlags).toEqual([]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "code fingerprint detects file edits, token loader preserves >=24-char tokens, and autonomy state round-trips cleanly",
    {
      autoLand: Arbitrary.schema(Schema.Boolean),
      autoPush: Arbitrary.schema(Schema.Boolean),
      autoUpgrade: Arbitrary.schema(Schema.Boolean),
      intervalMin: intBetween(0, 360),
      slug: slugArb,
    },
    ({ autoLand, autoPush, autoUpgrade, intervalMin, slug }) => {
      const tmp = mkdtempSync(join(tmpdir(), "lion-hr-prop-"));
      try {
        const rel = `${slug}.ts`;
        const abs = join(tmp, rel);
        writeFileSync(abs, `export const v = "${slug}-1";\n`, "utf8");
        const fp1 = computeCodeFingerprint(tmp, [rel]);
        expect(computeCodeFingerprint(tmp, [rel])).toBe(fp1);

        writeFileSync(abs, `export const v = "${slug}-2-upgraded";\n`, "utf8");
        const future = new Date(Date.now() + 5000);
        utimesSync(abs, future, future);
        const fp2 = computeCodeFingerprint(tmp, [rel]);
        expect(fp2).not.toBe(fp1);

        const tokPath = join(tmp, "token-3040");
        const longTok = `tok_${slug}_0123456789abcdef0123456789`;
        expect(loadOrPreserveOpsToken(tokPath, "fallback-tok")).toBe(
          "fallback-tok"
        );
        writeFileSync(tokPath, `${longTok}\n`, "utf8");
        expect(loadOrPreserveOpsToken(tokPath, "fallback-tok")).toBe(longTok);

        const statePath = join(tmp, "state-3040.json");
        const base = createDefaultOpsUiState().autonomy;
        const saved = {
          ...base,
          autoLandBranches: autoLand,
          autoPushMain: autoPush,
          autoUpgradeOnCodeChange: autoUpgrade,
          researchIntervalMin: intervalMin,
        };
        savePersistedOpsAutonomy(statePath, saved);
        const loaded = loadPersistedOpsAutonomy(statePath, base);
        expect(loaded.autoLandBranches).toBe(autoLand);
        expect(loaded.autoPushMain).toBe(autoPush);
        expect(loaded.autoUpgradeOnCodeChange).toBe(autoUpgrade);
        expect(loaded.researchIntervalMin).toBe(intervalMin);
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "startOpsServer preserves bearer token and autonomy toggles across simulated hot-reloads and merge-queue lock reclaims dead PIDs",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-ops-reload-"));
        const storePath = join(tmp, "lion-project.sqlite");
        const tokenPath = join(tmp, "token-reload");
        const statePath = join(tmp, "state-reload.json");
        const lockDir = join(tmp, "locks");
        let srv1: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        let srv2: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          // Dead-PID lock reclamation & live-parent-PID exclusion
          const lockFile = join(lockDir, "lion-merge-queue.lock");
          const first = acquireMergeQueueLock(lockDir);
          expect(first.acquired).toBe(true);
          expect(first.lockPath).toBe(lockFile);
          releaseMergeQueueLock(first.lockPath);
          expect(existsSync(lockFile)).toBe(false);

          writeFileSync(lockFile, "99999999", "utf8");
          const reclaimed = acquireMergeQueueLock(lockDir);
          expect(reclaimed.acquired).toBe(true);
          releaseMergeQueueLock(reclaimed.lockPath);

          if (process.ppid > 1 && process.ppid !== process.pid) {
            writeFileSync(lockFile, String(process.ppid), "utf8");
            const blocked = acquireMergeQueueLock(lockDir);
            expect(blocked.acquired).toBe(false);
            rmSync(lockFile, { force: true });
          }

          // Server 1 starts with preserveToken + persisted statePath
          srv1 = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            preserveToken: true,
            repoRoot: tmp,
            statePath,
            storePath,
            tokenPath,
          });
          const tok1 = srv1.authToken;
          const post = (
            url: string,
            tok: string,
            action: Record<string, unknown>,
            value?: unknown
          ) =>
            fetch(`${url}/api/ops/action`, {
              body: JSON.stringify({ action, value }),
              headers: {
                Authorization: `Bearer ${tok}`,
                "Content-Type": "application/json",
                "X-Lion-Ops": "1",
              },
              method: "POST",
            });

          expect(
            (await post(srv1.url, tok1, { type: "set-auto-push" }, false))
              .status
          ).toBe(200);
          expect(
            (await post(srv1.url, tok1, { type: "set-auto-upgrade" }, false))
              .status
          ).toBe(200);
          expect(
            (await post(srv1.url, tok1, { type: "set-autonomy" }, "30")).status
          ).toBe(200);

          await srv1.close();
          srv1 = undefined;
          // Simulate hot-reload keeping token file intact
          writeFileSync(tokenPath, `${tok1}\n`, { mode: 0o600 });

          // Server 2 boots on the same tokenPath + statePath
          srv2 = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            preserveToken: true,
            repoRoot: tmp,
            statePath,
            storePath,
            tokenPath,
          });
          expect(srv2.authToken).toBe(tok1);
          const restored = loadPersistedOpsAutonomy(
            statePath,
            createDefaultOpsUiState().autonomy
          );
          expect(restored.autoPushMain).toBe(false);
          expect(restored.autoUpgradeOnCodeChange).toBe(false);
          expect(restored.researchIntervalMin).toBe(30);

          // Verify Merge tab renders both new controls using preserved bearer token
          const uiRes = await fetch(`${srv2.url}/api/ops/ui?tab=merge`, {
            headers: { Authorization: `Bearer ${tok1}` },
          });
          expect(uiRes.status).toBe(200);
          const treeJson = JSON.stringify(await uiRes.json());
          expect(treeJson).toContain("ops-merge-auto-push");
          expect(treeJson).toContain("ops-merge-auto-upgrade");
          expect(slug.length).toBeGreaterThanOrEqual(3);
        } finally {
          if (srv1 !== undefined) {
            await srv1.close();
          }
          if (srv2 !== undefined) {
            await srv2.close();
          }
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "merge-queue recovers crash-stranded testing items, prunes phantom branches, supersedes already-merged rows, closes reconcile tasks, and auto-pushes origin/main",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const { bareDir, repoDir } = initTempRepoWithOrigin("lion-mq-rec-");
        const baseDir = join(repoDir, "..");
        const storePath = join(baseDir, "lion-project.sqlite");
        try {
          const baseSha = resolveGitSha(repoDir, "main");

          // 1. Branch A: real commits stranded in "testing" after a crashed merger
          const strandedBranch = `worker/crash-${slug}-e1`;
          expect(gitExec(repoDir, ["checkout", "-b", strandedBranch]).ok).toBe(
            true
          );
          const strandedSha = gitCommitFile(
            repoDir,
            `stranded-${slug}.txt`,
            `recovered ${slug}\n`,
            `feat: stranded ${slug}`
          );
          expect(gitExec(repoDir, ["checkout", "main"]).ok).toBe(true);

          // 2. Branch B: already merged into main, with stale rejected row + open reconcile task
          const alreadyBranch = `worker/old-${slug}-e1`;
          expect(gitExec(repoDir, ["checkout", "-b", alreadyBranch]).ok).toBe(
            true
          );
          const alreadySha = gitCommitFile(
            repoDir,
            `already-${slug}.txt`,
            `already landed ${slug}\n`,
            `feat: already ${slug}`
          );
          expect(gitExec(repoDir, ["checkout", "main"]).ok).toBe(true);
          expect(
            gitExec(repoDir, ["merge", "--no-ff", "--no-edit", alreadyBranch])
              .ok
          ).toBe(true);

          expect(inspectBranchState(repoDir, "main", strandedBranch)).toEqual({
            ahead: 1,
            exists: true,
            mergedIntoTarget: false,
          });
          expect(inspectBranchState(repoDir, "main", alreadyBranch)).toEqual({
            ahead: 0,
            exists: true,
            mergedIntoTarget: true,
          });
          expect(
            inspectBranchState(repoDir, "main", `worker/phantom-${slug}-e1`)
          ).toEqual({ ahead: 0, exists: false, mergedIntoTarget: false });

          // Seed SQLite DB with all 3 defective states
          await withSharedQueueRetry(repoDir, storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              createdAtMs: Date.now(),
              id: `crash-${slug}`,
              magnitude: "S",
              title: `Crash task ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: Date.now(),
              id: `reconcile-old-${slug}-r1`,
              magnitude: "M",
              title: `Stale reconcile for already-merged ${alreadyBranch}`,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: strandedBranch,
              epoch: 1,
              headSha: strandedSha,
              id: `mq-crash-${slug}-e1`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/phantom-${slug}-e1`,
              epoch: 1,
              headSha: baseSha,
              id: `branch:worker/phantom-${slug}-e1`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: alreadyBranch,
              epoch: 1,
              headSha: alreadySha,
              id: `mq-old-${slug}-e1`,
              status: "rejected",
            });
          });

          const rep = await runGitSpeculativeMergeCycle({
            autoPush: true,
            drainAll: true,
            dryRun: false,
            noDefaultValidate: true,
            refreshProbes: false,
            repoRoot: repoDir,
            storePath,
            targetBranch: "main",
          });

          expect(rep.recoveredTesting).toContain(
            `mq-crash-${slug}-e1:requeued`
          );
          expect(rep.prunedPhantoms).toContain(
            `branch:worker/phantom-${slug}-e1`
          );
          expect(rep.supersededMerged).toContain(`mq-old-${slug}-e1`);
          expect(rep.closedReconciles).toContain(`reconcile-old-${slug}-r1`);
          expect(rep.cycle.merged.map((m) => m.branch)).toContain(
            strandedBranch
          );
          expect(rep.pushed).toBe(true);
          expect(rep.pushError).toBeUndefined();

          // Bare origin/main must match finalTargetSha
          expect(resolveGitSha(bareDir, "refs/heads/main")).toBe(
            rep.finalTargetSha
          );

          // Verify SQLite final statuses
          await withSharedQueueRetry(repoDir, storePath, async (h) => {
            const taskRows = await queryRows(h.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"],
            ]);
            const statusByTask = new Map(
              taskRows.map((r) => [String(r.id), String(r.status)])
            );
            expect(statusByTask.get(`crash-${slug}`)).toBe("done");
            expect(statusByTask.get(`reconcile-old-${slug}-r1`)).toBe("done");
          });
        } finally {
          rmSync(baseDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("verifies all 65/65 Lion formal proofs and TLA+ checks including hot-reload, no-spin clock, and crash-safe merge recovery", () => {
    const checks = runOpsFormalVerification();
    expect(checks.length).toBeGreaterThanOrEqual(65);
    const defaults = createDefaultOpsUiState().autonomy;
    expect(defaults.autoLandBranches).toBe(true);
    expect(defaults.autoPushMain).toBe(true);
    expect(defaults.autoUpgradeOnCodeChange).toBe(true);
    expect(defaults.researchIntervalMin).toBe(60);
    for (const name of [
      "hot_reload_drain_and_crash_guard",
      "clock_advance_no_spin_guard",
      "hot_reload_zero_drop_safety",
      "hot_reload_kills_active_worker_bug_caught",
      "hot_reload_self_upgrade_liveness",
      "hot_reload_drain_safety",
      "hot_reload_starvation_bug_caught",
      "hot_reload_drain_liveness",
      "merge_testing_crash_recovery_safety",
      "merge_testing_crash_recovery_liveness",
    ]) {
      expect(checks.some((c) => c.name === name && c.holds && c.valid)).toBe(
        true
      );
    }
    for (const c of checks) {
      expect(c.holds).toBe(true);
      expect(c.valid).toBe(true);
    }
  });

  it.prop(
    "shouldPauseConductorSpawnsForHotReload, evaluateOpsHotReloadTick checkoutPending detection, and formatNoPlannedResearchLeadError prevent starvation and report charter blocks truthfully",
    {
      allowance: Arbitrary.schema(
        Schema.Literals([
          "allow",
          "block_daily_cap",
          "block_weekly_cap",
          "block_circuit_breaker",
        ])
      ),
      autoUpgrade: Arbitrary.schema(Schema.Boolean),
      codeChanged: Arbitrary.schema(Schema.Boolean),
      exitOnHotReload: Arbitrary.schema(Schema.Boolean),
      slug: slugArb,
      spentToday: intBetween(0, 5000),
      spentWeek: intBetween(0, 20_000),
    },
    ({
      allowance,
      autoUpgrade,
      codeChanged,
      exitOnHotReload,
      slug,
      spentToday,
      spentWeek,
    }) => {
      expect(
        shouldPauseConductorSpawnsForHotReload(
          codeChanged,
          autoUpgrade,
          exitOnHotReload
        )
      ).toBe(codeChanged && autoUpgrade && exitOnHotReload);

      const errMsg = formatNoPlannedResearchLeadError(
        allowance,
        spentToday,
        spentWeek,
        allowance === "allow" ? 1 : 0
      );
      if (allowance === "allow") {
        expect(errMsg).toBe(
          "No eligible research lead found in inbox or frontier."
        );
      } else {
        expect(errMsg).toContain(allowance);
        expect(errMsg).toContain(`spentToday=${spentToday}c`);
        expect(errMsg).toContain(`spentWeek=${spentWeek}c`);
      }

      // Live temp repo check: advancing refs/heads/main while runningProcs > 0
      // must surface codeChanged=true (checkoutPending) without mutating HEAD,
      // then fast-forward and request reload as soon as runningProcs drops to 0.
      const { bareDir, repoDir } = initTempRepoWithOrigin(
        `lion-hr-drain-${slug}-`
      );
      const baseDir = join(bareDir, "..");
      try {
        const bootHeadSha = resolveGitSha(repoDir, "HEAD");
        const bootFp = computeCodeFingerprint(repoDir, OPS_WATCHED_PATHS);
        const sideBranch = `side-${slug}`;
        expect(gitExec(repoDir, ["checkout", "-b", sideBranch]).ok).toBe(true);
        const nextSha = gitCommitFile(
          repoDir,
          "README.md",
          `# upgraded ${slug}\n`,
          `upgrade ${slug}`
        );
        expect(gitExec(repoDir, ["checkout", "main"]).ok).toBe(true);
        // Simulate merge-queue / sibling worktree fast-forwarding refs/heads/main
        // while main's working tree still matches bootHeadSha.
        expect(
          gitExec(repoDir, ["update-ref", "refs/heads/main", nextSha]).ok
        ).toBe(true);

        const busyTick = evaluateOpsHotReloadTick(
          repoDir,
          bootFp,
          bootHeadSha,
          1,
          true,
          true
        );
        expect(busyTick.codeChanged).toBe(true);
        expect(busyTick.ffUpgraded).toBe(false);
        expect(busyTick.shouldReload).toBe(false);
        // Working tree must remain untouched at bootHeadSha while busy.
        expect(gitExec(repoDir, ["diff", "--quiet", bootHeadSha]).ok).toBe(
          true
        );

        const idleTick = evaluateOpsHotReloadTick(
          repoDir,
          bootFp,
          bootHeadSha,
          0,
          true,
          true
        );
        expect(idleTick.ffUpgraded).toBe(true);
        expect(idleTick.codeChanged).toBe(true);
        expect(idleTick.shouldReload).toBe(true);
        expect(resolveGitSha(repoDir, "HEAD")).toBe(nextSha);
      } finally {
        rmSync(baseDir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );
});
