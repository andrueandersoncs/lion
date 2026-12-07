import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  collectOpsSnapshot,
  dedupeActiveWorkers,
  dedupeManagedProcesses,
  type OpsLiveWorkerItem,
  type OpsManagedProcess,
  shouldReplaceLiveWorkerEntry,
  shouldReplaceManagedProcess,
} from "../ops-snapshot.ts";
import { discoverOpsProofPaths } from "../ops-ui.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  recordWorkerHeartbeat,
} from "../work-queue.ts";
import {
  classifySignalKillTarget,
  collectDescendantProcesses,
  commitWorkerWipCheckpoint,
  forwardTerminationToChildGroups,
  parsePsProcessTable,
  resolveSignalExitCode,
  runWorkerPool,
  selectSignalForwardTargets,
  shouldTrapWorkerSignal,
  type WorkerSignalShutdownInfo,
} from "../worker-cli.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const gitIn = (cwd: string, args: readonly string[]): string => {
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

const waitUntil = async (
  predicate: () => boolean,
  timeoutMs = 2000
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
};

const initTempRepo = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  gitIn(dir, ["init", "-b", "main"]);
  gitIn(dir, ["config", "user.email", "worker-test@lionlang.dev"]);
  gitIn(dir, ["config", "user.name", "Worker Test"]);
  writeFileSync(join(dir, "README.md"), "# temp repo\n", "utf8");
  gitIn(dir, ["add", "-A"]);
  gitIn(dir, ["commit", "-m", "chore: initial commit"]);
  return dir;
};

describe("Worker SIGTERM/SIGINT child agy process-group forwarding, WIP checkpointing, and Active Workers deduplication", () => {
  it.prop(
    "signal exit codes, single-shot trap idempotency, and POSIX kill-target safety hold universally",
    {
      childPgid: intBetween(-5, 50_000),
      childPid: intBetween(-5, 50_000),
      selfPgid: intBetween(2, 50_000),
      selfPid: intBetween(2, 50_000),
    },
    ({ childPgid, childPid, selfPgid, selfPid }) => {
      expect(resolveSignalExitCode("SIGINT")).toBe(130);
      expect(resolveSignalExitCode("SIGTERM")).toBe(143);
      expect(shouldTrapWorkerSignal("SIGTERM", false)).toBe(true);
      expect(shouldTrapWorkerSignal("SIGINT", false)).toBe(true);
      expect(shouldTrapWorkerSignal("SIGTERM", true)).toBe(false);
      expect(shouldTrapWorkerSignal("SIGINT", true)).toBe(false);
      expect(shouldTrapWorkerSignal("SIGHUP", false)).toBe(false);

      const tgt = classifySignalKillTarget(
        selfPid,
        selfPgid,
        childPid,
        childPgid
      );
      expect(tgt).not.toBe(selfPid);
      expect(tgt).not.toBe(-selfPgid);
      expect(tgt).not.toBe(-1);
      expect(tgt).not.toBe(1);

      if (childPid <= 1 || childPid === selfPid) {
        expect(tgt).toBe(0);
      } else if (
        childPgid > 1 &&
        childPgid !== selfPgid &&
        childPgid !== selfPid
      ) {
        expect(tgt).toBe(-childPgid);
      } else {
        expect(tgt).toBe(childPid);
      }
    }
  );

  it.prop(
    "ps process-tree traversal forwards termination to isolated child agy process groups without self-signaling",
    {
      agyOffset: intBetween(10, 500),
      grandchildOffset: intBetween(501, 900),
      samePgidOffset: intBetween(901, 1300),
      selfPid: intBetween(2000, 10_000),
      unrelatedOffset: intBetween(1301, 2000),
    },
    ({
      agyOffset,
      grandchildOffset,
      samePgidOffset,
      selfPid,
      unrelatedOffset,
    }) => {
      const selfPgid = selfPid - 1;
      const agyPid = selfPid + agyOffset;
      const agyPgid = agyPid;
      const grandchildPid = selfPid + grandchildOffset;
      const sameGroupChildPid = selfPid + samePgidOffset;
      const unrelatedPid = selfPid + unrelatedOffset;

      const psRaw = [
        `  ${selfPid}   100  ${selfPgid} bun run worker --concurrency 2`,
        `  ${agyPid}  ${selfPid}  ${agyPgid} agy --print --output-format stream-json`,
        `  ${grandchildPid}  ${agyPid}  ${agyPgid} sh -c bun run check`,
        `  ${sameGroupChildPid}  ${selfPid}  ${selfPgid} agy --inline`,
        `  ${unrelatedPid}   100  ${unrelatedPid} agy --unrelated`,
      ].join("\n");

      const table = parsePsProcessTable(psRaw);
      expect(table).toHaveLength(5);

      const descendants = collectDescendantProcesses(selfPid, table);
      const descPids = descendants.map((d) => d.pid);
      expect(descPids).toContain(agyPid);
      expect(descPids).toContain(grandchildPid);
      expect(descPids).toContain(sameGroupChildPid);
      expect(descPids).not.toContain(selfPid);
      expect(descPids).not.toContain(unrelatedPid);

      const planned = selectSignalForwardTargets(
        selfPid,
        selfPgid,
        descendants
      );
      expect(planned).toEqual([-agyPgid, sameGroupChildPid]);

      const signaled: Array<{
        readonly sig: string;
        readonly target: number;
      }> = [];
      const sent = forwardTerminationToChildGroups(
        selfPid,
        "SIGTERM",
        (target, sig) => {
          signaled.push({ sig, target });
        },
        psRaw
      );
      expect(sent).toEqual([-agyPgid, sameGroupChildPid]);
      expect(signaled).toEqual([
        { sig: "SIGTERM", target: -agyPgid },
        { sig: "SIGTERM", target: sameGroupChildPid },
      ]);
      expect(sent).not.toContain(selfPid);
      expect(sent).not.toContain(-selfPgid);
      expect(sent).not.toContain(unrelatedPid);
      expect(sent).not.toContain(-unrelatedPid);
    }
  );

  it.prop(
    "Active Workers deduplication strictly prefers highest live epoch per taskId and assigns distinct managed worker IDs",
    {
      e1: intBetween(1, 5),
      e2: intBetween(6, 12),
      pidBase: intBetween(10_000, 30_000),
      slugA: segArb,
      slugB: segArb,
      tsA: intBetween(1000, 5000),
      tsB: intBetween(5001, 9000),
    },
    ({ e1, e2, pidBase, slugA, slugB, tsA, tsB }) => {
      const taskA = `task-a-${slugA}`;
      const taskB = `task-b-${slugB}-2`;
      const pid1 = pidBase;
      const pid2 = pidBase + 1;
      const pid3 = pidBase + 2;

      expect(
        shouldReplaceLiveWorkerEntry(e2, false, tsA, false, e1, true, tsB, true)
      ).toBe(true);
      expect(
        shouldReplaceLiveWorkerEntry(e1, true, tsB, true, e2, false, tsA, false)
      ).toBe(false);
      expect(
        shouldReplaceLiveWorkerEntry(e2, true, tsA, false, e2, false, tsB, true)
      ).toBe(true);
      expect(
        shouldReplaceLiveWorkerEntry(e2, true, tsB, false, e2, true, tsA, true)
      ).toBe(true);
      expect(shouldReplaceManagedProcess(true, false)).toBe(true);
      expect(shouldReplaceManagedProcess(false, true)).toBe(false);

      const managedProcs: OpsManagedProcess[] = [
        {
          command: "bun run worker --once",
          exitCode: 0,
          id: "worker-1",
          kind: "worker",
          logLines: [],
          pid: pid1,
          startedAt: "2026-12-07T00:00:00.000Z",
          status: "exited",
        },
        {
          command: "bun run worker --once",
          exitCode: null,
          id: "worker-1",
          kind: "worker",
          logLines: [],
          pid: pid1,
          startedAt: "2026-12-07T00:01:00.000Z",
          status: "running",
        },
        {
          command: "bun run worker --once",
          exitCode: null,
          id: "worker-2",
          kind: "worker",
          logLines: [],
          pid: pid2,
          startedAt: "2026-12-07T00:02:00.000Z",
          status: "running",
        },
      ];
      const dedupedProcs = dedupeManagedProcesses(managedProcs);
      expect(dedupedProcs).toHaveLength(2);
      expect(dedupedProcs.find((p) => p.id === "worker-1")?.status).toBe(
        "running"
      );

      const candidates: OpsLiveWorkerItem[] = [
        {
          agentId: "worker-1",
          alive: true,
          branch: `worker/${taskA}-e${e1}`,
          epoch: e1,
          logTail: [],
          phase: "running",
          pid: pid1,
          source: "heartbeat",
          taskId: taskA,
          updatedAtMs: tsB,
        },
        {
          agentId: "worker-1",
          alive: true,
          branch: `worker/${taskA}-e${e2}`,
          epoch: e2,
          logTail: [],
          phase: "validating",
          pid: pid1,
          source: "heartbeat",
          taskId: taskA,
          updatedAtMs: tsA,
        },
        {
          agentId: "worker-1",
          alive: true,
          branch: `worker/${taskA}-e${e2}`,
          epoch: e2,
          logTail: [],
          phase: "running",
          pid: undefined,
          source: "lease",
          taskId: taskA,
          updatedAtMs: tsB,
        },
        {
          agentId: "worker-1",
          alive: true,
          branch: `worker/${taskB}-e${e1}`,
          epoch: e1,
          logTail: [],
          phase: "running",
          pid: pid2,
          source: "heartbeat",
          taskId: taskB,
          updatedAtMs: tsB,
        },
        {
          agentId: "worker-1",
          alive: true,
          branch: `worker/task-c-${slugA}-e1`,
          epoch: 1,
          logTail: [],
          phase: "running",
          pid: pid3,
          source: "heartbeat",
          taskId: `task-c-${slugA}`,
          updatedAtMs: tsA,
        },
        {
          agentId: "worker-dead",
          alive: false,
          branch: `worker/${taskA}-e99`,
          epoch: 99,
          logTail: [],
          phase: "running",
          pid: 999_999,
          source: "heartbeat",
          taskId: taskA,
          updatedAtMs: tsB,
        },
      ];

      const result = dedupeActiveWorkers(candidates, dedupedProcs);
      expect(result).toHaveLength(3);
      const taskIds = result.map((w) => w.taskId);
      expect(new Set(taskIds).size).toBe(3);

      const agentIds = result.map((w) => w.agentId);
      expect(new Set(agentIds).size).toBe(3);

      const rowA = result.find((w) => w.taskId === taskA);
      expect(rowA?.epoch).toBe(e2);
      expect(rowA?.source).toBe("heartbeat");
      expect(rowA?.agentId).toBe("worker-1");
      expect(rowA?.managedProcessId).toBe("worker-1");

      const rowB = result.find((w) => w.taskId === taskB);
      expect(rowB?.agentId).toBe("worker-2");
      expect(rowB?.managedProcessId).toBe("worker-2");

      const rowC = result.find((w) => w.taskId === `task-c-${slugA}`);
      expect(rowC?.agentId).toBe(`worker-1#${pid3}`);
    }
  );

  it("traps SIGTERM inside runWorkerPool to forward termination to child process groups and commit a WIP checkpoint before exiting", async () => {
    const repoDir = initTempRepo("lion-sigterm-wip-");
    const storePath = join(repoDir, ".git/lion-project.sqlite");
    const beforeTerm = process.listenerCount("SIGTERM");
    const beforeInt = process.listenerCount("SIGINT");
    let detachedChildPid: number | undefined;
    try {
      await withSharedQueueRetry(repoDir, storePath, async (h) => {
        await enqueueWorkTask(h.session, {
          createdAtMs: 1000,
          id: "sigterm-wip-task",
          magnitude: "S",
          title: "Test SIGTERM WIP checkpointing",
        });
      });

      let shutdownInfo: WorkerSignalShutdownInfo | undefined;
      const report = await runWorkerPool({
        concurrency: 1,
        drainMergeQueue: false,
        executeTask: async (ctx) => {
          writeFileSync(
            join(ctx.worktreeDir, "partial-work.txt"),
            "important uncommitted progress\n",
            "utf8"
          );
          const child = spawn("sh", ["-c", "sleep 30"], {
            cwd: ctx.worktreeDir,
            detached: true,
            stdio: "ignore",
          });
          detachedChildPid = child.pid;
          child.unref();
          await waitUntil(() => detachedChildPid !== undefined, 500);
          process.emit("SIGTERM", "SIGTERM");
          await waitUntil(() => shutdownInfo !== undefined, 2000);
          return { error: "interrupted-by-sigterm", ok: false, turns: 1 };
        },
        once: true,
        onSignalShutdown: (info) => {
          shutdownInfo = info;
        },
        repoRoot: repoDir,
        storePath,
        targetBranch: "main",
      });

      expect(process.listenerCount("SIGTERM")).toBe(beforeTerm);
      expect(process.listenerCount("SIGINT")).toBe(beforeInt);
      expect(report.terminatedBySignal).toBe("SIGTERM");
      expect(shutdownInfo).toBeDefined();
      expect(shutdownInfo?.signal).toBe("SIGTERM");
      expect(shutdownInfo?.exitCode).toBe(143);
      expect(shutdownInfo?.checkpointedTasks).toEqual(["sigterm-wip-task"]);
      expect(detachedChildPid).toBeDefined();
      expect(shutdownInfo?.signaledTargets).toContain(-(detachedChildPid ?? 0));

      const branch = "worker/sigterm-wip-task-e1";
      const commitSubject = gitIn(repoDir, [
        "log",
        "-1",
        "--pretty=%s",
        branch,
      ]);
      expect(commitSubject).toContain("wip(worker): sigterm-wip-task");
      expect(commitSubject).toContain("SIGTERM checkpoint");
      const savedContent = gitIn(repoDir, [
        "show",
        `${branch}:partial-work.txt`,
      ]);
      expect(savedContent).toBe("important uncommitted progress");

      // Direct commitWorkerWipCheckpoint returns false on missing or clean directories
      expect(
        commitWorkerWipCheckpoint(
          join(repoDir, "does-not-exist"),
          branch,
          "worker-1",
          "sigterm-wip-task",
          1
        )
      ).toBe(false);
    } finally {
      if (detachedChildPid !== undefined) {
        try {
          process.kill(-detachedChildPid, "SIGKILL");
        } catch {
          // already terminated by SIGTERM trap
        }
      }
      rmSync(repoDir, { force: true, recursive: true });
    }
  });

  it("collectOpsSnapshot deduplicates multi-epoch live heartbeats by taskId and suppresses stale lower-epoch heartbeats behind stopped epochs", async () => {
    const repoDir = initTempRepo("lion-ops-dedup-");
    const storePath = join(repoDir, ".git/lion-project.sqlite");
    try {
      await withSharedQueueRetry(repoDir, storePath, async (h) => {
        await enqueueWorkTask(h.session, {
          createdAtMs: 1000,
          id: "dedup-task-a",
          magnitude: "S",
          title: "Task A multi-epoch live",
        });
        await enqueueWorkTask(h.session, {
          createdAtMs: 2000,
          id: "dedup-task-b",
          magnitude: "S",
          title: "Task B colliding agent",
        });
        await enqueueWorkTask(h.session, {
          createdAtMs: 3000,
          id: "dedup-task-stopped",
          magnitude: "S",
          title: "Task stopped at epoch 2",
        });
        await claimWorkTask(h.session, {
          agentId: "worker-1",
          nowMs: 1000,
          taskId: "dedup-task-a",
          ttlMs: 300_000,
        });
        // Task A has both epoch 1 (worker-1) and epoch 2 (worker-2) live heartbeats (epoch 2 must win!)
        await recordWorkerHeartbeat(h.session, {
          agentId: "worker-1",
          branch: "worker/dedup-task-a-e1",
          epoch: 1,
          phase: "running",
          pid: process.pid,
          taskId: "dedup-task-a",
          updatedAtMs: 5000,
        });
        await recordWorkerHeartbeat(h.session, {
          agentId: "worker-2",
          branch: "worker/dedup-task-a-e2",
          epoch: 2,
          phase: "validating",
          pid: process.pid,
          taskId: "dedup-task-a",
          updatedAtMs: 4000,
        });
        // Task B has a live lease on agentId "worker-2" (colliding with Task A's winning agentId)
        await claimWorkTask(h.session, {
          agentId: "worker-2",
          nowMs: 2500,
          taskId: "dedup-task-b",
          ttlMs: 300_000,
        });
        // Task C has a stale epoch-1 live heartbeat (worker-3) superseded by epoch-2 stopped heartbeat (worker-4)
        await recordWorkerHeartbeat(h.session, {
          agentId: "worker-3",
          branch: "worker/dedup-task-stopped-e1",
          epoch: 1,
          phase: "running",
          pid: process.pid,
          taskId: "dedup-task-stopped",
          updatedAtMs: 5000,
        });
        await recordWorkerHeartbeat(h.session, {
          agentId: "worker-4",
          branch: "worker/dedup-task-stopped-e2",
          epoch: 2,
          phase: "stopped",
          pid: process.pid,
          taskId: "dedup-task-stopped",
          updatedAtMs: 6000,
        });
      });

      const snap = await collectOpsSnapshot({
        processes: [
          {
            command: "bun run worker --once",
            exitCode: null,
            id: "worker-1",
            kind: "worker",
            logLines: [],
            pid: process.pid,
            startedAt: "2026-12-07T00:00:00.000Z",
            status: "running",
          },
          {
            command: "bun run worker --once",
            exitCode: null,
            id: "worker-2",
            kind: "worker",
            logLines: [],
            pid: process.ppid > 0 ? process.ppid : process.pid + 1,
            startedAt: "2026-12-07T00:00:01.000Z",
            status: "running",
          },
          {
            command: "bun run worker --once",
            exitCode: 0,
            id: "worker-2",
            kind: "worker",
            logLines: [],
            pid: process.ppid > 0 ? process.ppid : process.pid + 1,
            startedAt: "2026-12-07T00:00:00.000Z",
            status: "exited",
          },
        ],
        repoRoot: repoDir,
        storePath,
      });

      expect(snap.processes).toHaveLength(2);
      expect(snap.liveWorkers).toHaveLength(2);
      const taskA = snap.liveWorkers.find((w) => w.taskId === "dedup-task-a");
      const taskB = snap.liveWorkers.find((w) => w.taskId === "dedup-task-b");
      const taskStopped = snap.liveWorkers.find(
        (w) => w.taskId === "dedup-task-stopped"
      );
      expect(taskA?.epoch).toBe(2);
      expect(taskA?.phase).toBe("validating");
      expect(taskStopped).toBeUndefined();
      expect(taskA?.agentId).not.toBe(taskB?.agentId);
      expect(new Set(snap.liveWorkers.map((w) => w.taskId)).size).toBe(2);
      expect(new Set(snap.liveWorkers.map((w) => w.agentId)).size).toBe(2);
    } finally {
      rmSync(repoDir, { force: true, recursive: true });
    }
  });

  it("formal proof and TLA+ shards under packages/metrics/ops/proofs/ are auto-discovered and pass all proof/prove, proof/smt, proof/invariant, negative proof/bmc, proof/liveness, and proof/refines checks", () => {
    const discovered = discoverOpsProofPaths(REPOSITORY);
    const formalPath = join(
      REPOSITORY,
      "packages/metrics/ops/proofs/worker-sigterm-wip-and-active-dedup.formal.lion.json"
    );
    const tlaPath = join(
      REPOSITORY,
      "packages/metrics/ops/proofs/worker-sigterm-wip-and-active-dedup.tla.lion.json"
    );
    expect(discovered).toContain(formalPath);
    expect(discovered).toContain(tlaPath);

    for (const proofPath of [formalPath, tlaPath]) {
      const program = JSON.parse(readFileSync(proofPath, "utf8")) as unknown;
      const results = Effect.runSync(run(program, stdlib)) as ReadonlyArray<{
        readonly detail: string;
        readonly holds: boolean;
        readonly kind: string;
        readonly name: string;
        readonly valid: boolean;
      }>;
      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeGreaterThanOrEqual(4);
      for (const r of results) {
        expect(r.holds, `${r.name}: ${r.detail}`).toBe(true);
        expect(r.valid, `${r.name} valid`).toBe(true);
      }
    }
  });
});
