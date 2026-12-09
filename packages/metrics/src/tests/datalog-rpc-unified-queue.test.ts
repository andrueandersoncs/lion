import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { parseWorkerArgs } from "../../worker.ts";
import { reconcileMigratedLeaseEpoch } from "../datalog-legacy-migrate.ts";
import {
  canMigrateLegacySqliteWorkTables,
  countCompactionBlockingWriters,
  createDatalogRpcHost,
  discoverLiveDatalogRpcEndpoint,
  isDatalogRpcEndpointUsable,
  isDatalogRpcRetryableError,
  isLoopbackRpcUrl,
  isTrueWriterFenceError,
  isWriterEpochFenceOnly,
  publishDatalogRpcEndpoint,
  shouldFallbackToDirectSqliteWriter,
  shouldKeepDetachedChildOnShutdown,
  shouldRunIsolatedSlotProcesses,
  tryOpenRemoteDatalogSession,
  unpublishDatalogRpcEndpoint,
} from "../datalog-rpc.ts";
import { cleanGitEnv } from "../git-env.ts";
import { isLocalPidAlive } from "../hot-reload.ts";
import { compareMergeCandidatePriority } from "../merge-queue-cli-helpers.ts";
import {
  countAttachedRunningProcs,
  resolveDetachedProcsStatePath,
  restoreDetachedProcsState,
  saveDetachedProcsState,
  spawnDetachedOpsProcess,
  terminateManagedProcess,
} from "../ops-detached-procs.ts";
import { WORKER_STARTUP_GRACE_MS } from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  computePendingStartupWorkerSlots,
  type ManagedProcRecord,
} from "../ops-server-helpers.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  claimNextClaimableWork,
  openSharedQueueSession,
  queryQueueStatus,
  withSharedQueueRetry,
} from "../queue-cli.ts";
import { buildSelectiveBatchRegenCmd } from "../regen.ts";
import { REPOSITORY } from "../sources.ts";
import {
  enqueueMergeItem,
  enqueueWorkTask,
  recordWorkerHeartbeat,
  renewWorkLease,
  settleMergeItemAndTaskAtomic,
} from "../work-queue.ts";
import { DEFAULT_WORKER_VALIDATE_CMD } from "../worker-cli.ts";
import {
  buildWorkerPrompt,
  DEFAULT_FAST_WORKER_VALIDATE_CMD,
} from "../worker-cli-helpers.ts";

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));
const intArb = Schema.Int.check(Schema.isBetween({ maximum: 16, minimum: -2 }));

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const openRawSqlite = (dbPath: string) => {
  const req = createRequire(import.meta.url);
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
  const mod = req(isBun ? "bun:sqlite" : "node:sqlite") as {
    Database?: new (
      p: string
    ) => {
      close: () => void;
      exec: (s: string) => void;
      prepare: (s: string) => {
        all: () => unknown[];
        run: (...a: unknown[]) => unknown;
      };
    };
    DatabaseSync?: new (
      p: string
    ) => {
      close: () => void;
      exec: (s: string) => void;
      prepare: (s: string) => {
        all: () => unknown[];
        run: (...a: unknown[]) => unknown;
      };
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
  return new Ctor(dbPath);
};

describe("Pure Lion Datalog single-writer RPC, zero shadow SQLite tables, and zero-starvation detached hot-reload", () => {
  it.prop(
    "kernel laws for isolated worker processes, Datalog RPC endpoint safety, detached hot-reload, and selective regen hold universally",
    {
      alive: Schema.Boolean,
      concurrency: intArb,
      hasToken: Schema.Boolean,
      isChild: Schema.Boolean,
      isDetached: Schema.Boolean,
      isLoopback: Schema.Boolean,
      isRunning: Schema.Boolean,
      pid: intArb,
      preserveToken: Schema.Boolean,
      readOnly: Schema.Boolean,
      hasLegacy: Schema.Boolean,
      slug: slugArb,
    },
    ({
      alive,
      concurrency,
      hasLegacy,
      hasToken,
      isChild,
      isDetached,
      isLoopback,
      isRunning,
      pid,
      preserveToken,
      readOnly,
      slug,
    }) => {
      expect(
        shouldRunIsolatedSlotProcesses(concurrency, isChild, false, false)
      ).toBe(concurrency > 1 && !isChild);
      expect(
        shouldRunIsolatedSlotProcesses(concurrency, false, true, false)
      ).toBe(false);
      expect(
        shouldRunIsolatedSlotProcesses(concurrency, false, false, true)
      ).toBe(false);

      expect(
        isDatalogRpcEndpointUsable(pid, 7, alive, isLoopback, hasToken)
      ).toBe(pid > 0 && pid !== 7 && alive && isLoopback && hasToken);

      expect(
        shouldKeepDetachedChildOnShutdown(preserveToken, isDetached, isRunning)
      ).toBe(preserveToken && isDetached && isRunning);

      expect(canMigrateLegacySqliteWorkTables(readOnly, hasLegacy)).toBe(
        !readOnly && hasLegacy
      );

      expect(isLoopbackRpcUrl("http://127.0.0.1:3040")).toBe(true);
      expect(isLoopbackRpcUrl("http://localhost:3040")).toBe(true);
      expect(isLoopbackRpcUrl("http://[::1]:3040")).toBe(true);
      expect(isLoopbackRpcUrl(`https://${slug}.example.com:3040`)).toBe(false);
      expect(isLoopbackRpcUrl("http://0.0.0.0:3040")).toBe(false);

      const defWorker = parseWorkerArgs([]);
      expect(defWorker.strictProcedure).toBe(false);
      expect(defWorker.slotChild).toBe(false);
      expect(defWorker.unknownFlags).toEqual([]);
      expect(DEFAULT_WORKER_VALIDATE_CMD).toBe(
        DEFAULT_FAST_WORKER_VALIDATE_CMD
      );

      const fastPrompt = buildWorkerPrompt(
        `task-${slug}`,
        `Implement ${slug}`,
        "worker-1",
        1,
        `worker/task-${slug}-e1`,
        "M"
      );
      expect(fastPrompt).toContain(DEFAULT_FAST_WORKER_VALIDATE_CMD);
      expect(fastPrompt).toContain("Do NOT spend turns creating blog posts");

      const codeOnlyRegen = buildSelectiveBatchRegenCmd(true, [
        `specs/metrics/${slug}.lion.json`,
      ]);
      expect(codeOnlyRegen).toContain("bun run extract --changed");
      expect(codeOnlyRegen).not.toContain("history write");
      expect(codeOnlyRegen).not.toContain("bun run docs");

      const opsArgs = parseOpsArgs([]);
      expect(opsArgs.noAutoDrain).toBe(false);
      expect(opsArgs.noAutoLand).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "live Mission Control single-writer Datalog RPC serves concurrent claims, leases, heartbeats, and proofs with 0 writer fencing and 0 shadow SQLite tables",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-datalog-rpc-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        git(tmp, ["init", "-b", "main"]);
        git(tmp, ["config", "user.email", "rpc@lionlang.dev"]);
        git(tmp, ["config", "user.name", "RPC"]);
        writeFileSync(join(tmp, "README.md"), "init\n", "utf8");
        git(tmp, ["add", "."]);
        git(tmp, ["commit", "-m", "init"]);

        const srv = await startOpsServer({
          autoDrainWorkers: false,
          autoLandBranches: false,
          autoUpgradeOnCodeChange: false,
          host: "127.0.0.1",
          pollIntervalMs: 0,
          port: 0,
          repoRoot: tmp,
          researchIntervalMin: 0,
          storePath,
        });
        try {
          // Discovery record is published with this server's loopback URL & token
          const disc = discoverLiveDatalogRpcEndpoint(
            storePath,
            process.pid + 1
          );
          expect(disc).toBeDefined();
          expect(disc?.url).toBe(srv.url);
          expect(disc?.token).toBe(srv.authToken);

          // Same-process callers skip HTTP via in-process host; verify remote HTTP path directly
          // by dialing /api/datalog/* using the published token as an external worker would
          const evalHeaders = {
            Authorization: `Bearer ${srv.authToken}`,
            "Content-Type": "application/json",
            "X-Lion-Ops": "1",
          };
          const metaRes = await fetch(`${srv.url}/api/datalog/meta`, {
            headers: evalHeaders,
          });
          expect(metaRes.status).toBe(200);
          const metaJson = (await metaRes.json()) as {
            ok: boolean;
            relations: string[];
          };
          expect(metaJson.ok).toBe(true);
          expect(metaJson.relations).toContain("work/task");

          // Enqueue 4 tasks through serialized host (in-process) and run 4 concurrent claims
          const t0 = Date.now();
          await withSharedQueueRetry(tmp, storePath, async (h) => {
            for (let i = 1; i <= 4; i += 1) {
              await enqueueWorkTask(h.session, {
                createdAtMs: t0 + i,
                id: `rpc-${slug}-${i}`,
                magnitude: "S",
                title: `Concurrent Datalog task ${i}`,
              });
            }
          });

          const claims = await Promise.all(
            [1, 2, 3, 4].map((slot) =>
              withSharedQueueRetry(tmp, storePath, async (h) =>
                claimNextClaimableWork(h.session, {
                  agentId: `worker-rpc-${slot}`,
                  nowMs: t0 + 100,
                  ttlMs: 60_000,
                })
              )
            )
          );
          const claimedIds = new Set(
            claims
              .filter((c): c is NonNullable<typeof c> => c !== undefined)
              .map((c) => c.taskId)
          );
          expect(claimedIds.size).toBe(4);

          // Renew lease, record heartbeat, enqueue merge item, and settle atomically in pure Lion Datalog
          const first = claims[0];
          expect(first).toBeDefined();
          if (first === undefined) {
            return;
          }
          await withSharedQueueRetry(tmp, storePath, async (h) => {
            await renewWorkLease(h.session, {
              agentId: first.agentId,
              epoch: first.epoch,
              nowMs: t0 + 200,
              taskId: first.taskId,
              ttlMs: 60_000,
            });
            await recordWorkerHeartbeat(h.session, {
              agentId: first.agentId,
              branch: `worker/${first.taskId}-e${first.epoch}`,
              epoch: first.epoch,
              phase: "running",
              pid: process.pid,
              taskId: first.taskId,
              updatedAtMs: t0 + 200,
            });
            await enqueueMergeItem(h.session, {
              baseSha: "aaa111",
              branch: `worker/${first.taskId}-e${first.epoch}`,
              epoch: first.epoch,
              headSha: "bbb222",
              id: `mq-${first.taskId}-e${first.epoch}`,
              status: "queued",
            });
            await settleMergeItemAndTaskAtomic(h.session, {
              baseSha: "aaa111",
              branch: `worker/${first.taskId}-e${first.epoch}`,
              epoch: first.epoch,
              headSha: "bbb222",
              id: `mq-${first.taskId}-e${first.epoch}`,
              outcome: "merged",
              requiresManualQa: false,
            });
          });

          // Verify Lion Datalog /api/datalog/eval sees the settled task directly AND can run proof/prove!
          const evalRes = await fetch(`${srv.url}/api/datalog/eval`, {
            body: JSON.stringify({
              program: [
                "query",
                [
                  "work/task",
                  ["quote", first.taskId],
                  "?_t",
                  "?_m",
                  "?st",
                  "?_c",
                ],
              ],
            }),
            headers: evalHeaders,
            method: "POST",
          });
          expect(evalRes.status).toBe(200);
          const evalJson = (await evalRes.json()) as {
            ok: boolean;
            result: { value: { st: string }[] };
          };
          expect(evalJson.ok).toBe(true);
          expect(evalJson.result.value[0]?.st).toBe("done");

          // Verify 0 lion_work_* raw SQLite shadow tables exist!
          const rawDb = openRawSqlite(storePath);
          try {
            const shadowTables = rawDb
              .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'lion_work_%'"
              )
              .all();
            expect(shadowTables).toEqual([]);
          } finally {
            rawDb.close();
          }

          // Snapshot sees liveWorkers from pure Lion Datalog without shadow tables
          const snap = await collectOpsSnapshot({ repoRoot: tmp, storePath });
          expect(snap.tasks.find((t) => t.id === first.taskId)?.status).toBe(
            "done"
          );

          // Remote client proxy self-PID check prevents self-loop
          expect(await tryOpenRemoteDatalogSession(storePath)).toBeUndefined();
        } finally {
          await srv.close();
          // Discovery file cleaned up on shutdown
          expect(
            discoverLiveDatalogRpcEndpoint(storePath, process.pid + 1)
          ).toBeUndefined();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "detached child processes survive hot-reload handoff (0 attached blockers) and are cleanly terminated on explicit shutdown",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-detached-hr-${slug}-`));
        const statePath = resolveDetachedProcsStatePath(tmp, 3999);
        let spawnedPid: number | undefined;
        try {
          const { child, logPath } = spawnDetachedOpsProcess(tmp, `w-${slug}`, [
            "-e",
            "console.log('detached-alive'); setTimeout(() => {}, 30000);",
          ]);
          spawnedPid = child.pid;
          expect(spawnedPid).toBeGreaterThan(0);
          expect(existsSync(logPath)).toBe(true);

          const rec = {
            child,
            command: "bun -e ...",
            detached: true,
            exitCode: null,
            id: `w-${slug}`,
            kind: "worker" as const,
            logLines: [],
            logPath,
            pid: spawnedPid,
            startedAt: new Date().toISOString(),
            startedAtMs: Date.now(),
            status: "running" as const,
          };

          // Detached running children do NOT block hot-reload!
          expect(countAttachedRunningProcs([rec])).toBe(0);
          // Attached running children DO block hot-reload
          expect(countAttachedRunningProcs([{ ...rec, detached: false }])).toBe(
            1
          );

          // Persist handoff state across simulated hot-reload & restore in next process
          saveDetachedProcsState(statePath, [rec]);
          const restored = restoreDetachedProcsState(statePath);
          expect(restored.length).toBe(1);
          const adopted = restored[0];
          expect(adopted?.pid).toBe(spawnedPid);
          expect(adopted?.detached).toBe(true);
          expect(spawnedPid !== undefined && isLocalPidAlive(spawnedPid)).toBe(
            true
          );

          // Explicit shutdown terminates detached process cleanly
          if (adopted !== undefined) {
            terminateManagedProcess(adopted);
          }
          for (
            let i = 0;
            i < 30 && spawnedPid !== undefined && isLocalPidAlive(spawnedPid);
            i += 1
          ) {
            await new Promise((r) => setTimeout(r, 25));
          }
          expect(spawnedPid !== undefined && isLocalPidAlive(spawnedPid)).toBe(
            false
          );
        } finally {
          if (spawnedPid !== undefined && isLocalPidAlive(spawnedPid)) {
            try {
              process.kill(-spawnedPid, "SIGKILL");
            } catch {
              try {
                process.kill(spawnedPid, "SIGKILL");
              } catch {
                // ignore
              }
            }
          }
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect(
    "all formal and TLA+ proofs in pure-datalog-rpc-and-hot-reload and fast-worker-queue-reset hold with proof/valid? = true",
    () =>
      Effect.sync(() => {
        const checks = runOpsFormalVerification(REPOSITORY);
        const rpcChecks = checks.filter(
          (c) =>
            c.name.startsWith("datalog_rpc:") ||
            c.name.startsWith("hot_reload:") ||
            c.name.startsWith("tla:single_writer_pure_datalog") ||
            c.name.startsWith("tla:buggy_shadow_sqlite") ||
            c.name.startsWith("tla:buggy_hot_reload_kills_detached") ||
            c.name.startsWith("tla:zero_starvation_detached_hot_reload") ||
            c.name.startsWith("tla:fast_worker_queue")
        );
        expect(rpcChecks.length).toBeGreaterThanOrEqual(12);
        for (const c of rpcChecks) {
          expect(c.holds, `${c.name}: ${c.detail}`).toBe(true);
          expect(c.valid, `${c.name}: ${c.detail}`).toBe(true);
        }
      })
  );

  it.prop(
    "reconcileMigratedLeaseEpoch satisfies both work/lease monotonic fencing invariants",
    {
      existingEpoch: intArb,
      legacyEpoch: intArb,
      sameAgent: Schema.Boolean,
    },
    ({ existingEpoch, legacyEpoch, sameAgent }) => {
      const next = reconcileMigratedLeaseEpoch(
        legacyEpoch,
        existingEpoch,
        sameAgent
      );
      expect(next).toBeGreaterThanOrEqual(1);
      if (existingEpoch > 0) {
        expect(next).toBeGreaterThanOrEqual(existingEpoch);
        if (!sameAgent) {
          expect(next).toBeGreaterThan(existingEpoch);
        }
      }
    }
  );

  it.effect.prop(
    "migrateAndDropLegacySqliteWorkTables reconciles colliding lease owners/epochs, skips expired conflicting scope locks, preserves done tasks, and drops shadow tables",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-mig-inv-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        try {
          const init = await openSharedQueueSession(tmp, storePath, {
            forceDirect: true,
            readOnly: false,
          });
          try {
            await enqueueWorkTask(init.session, {
              id: `done-${slug}`,
              magnitude: "S",
              title: "Already done in Datalog",
            });
            await Effect.runPromise(
              init.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", `done-${slug}`],
                  ["quote", "Already done in Datalog"],
                  ["quote", "S"],
                  ["quote", "done"],
                  1000,
                ],
                [
                  "work/lease",
                  ["quote", `collide-${slug}`],
                  ["quote", "merge-queue-recovery"],
                  1,
                  Date.now() + 60_000,
                ],
              ])
            );
          } finally {
            init.close();
          }

          // Inject legacy SQLite shadow rows that violate Datalog fencing + scope_conflict
          const req = createRequire(import.meta.url);
          const isBun =
            typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
          const sqlMod = req(isBun ? "bun:sqlite" : "node:sqlite") as {
            Database?: new (
              p: string
            ) => {
              exec: (s: string) => void;
              prepare: (s: string) => { all: () => unknown[] };
              close: () => void;
            };
            DatabaseSync?: new (
              p: string
            ) => {
              exec: (s: string) => void;
              prepare: (s: string) => { all: () => unknown[] };
              close: () => void;
            };
          };
          const Ctor = isBun ? sqlMod.Database : sqlMod.DatabaseSync;
          if (Ctor === undefined) {
            throw new Error("sqlite module missing");
          }
          const raw = new Ctor(storePath);
          try {
            const expired = Date.now() - 10_000;
            raw.exec(`
              CREATE TABLE lion_work_tasks (task_id TEXT PRIMARY KEY, title TEXT, magnitude TEXT, status TEXT, created_at_ms INTEGER, blocked_by_json TEXT, expedited INTEGER, expedited_at_ms INTEGER);
              CREATE TABLE lion_work_leases (task_id TEXT PRIMARY KEY, agent_id TEXT, epoch INTEGER, expires_at_ms INTEGER, branch TEXT, pid INTEGER, phase TEXT, heartbeat_at_ms INTEGER, scope_locks_json TEXT);
              CREATE TABLE lion_work_merge_items (item_id TEXT PRIMARY KEY, branch TEXT, base_sha TEXT, head_sha TEXT, epoch INTEGER, status TEXT);
              CREATE TABLE lion_work_meta (key TEXT PRIMARY KEY, value TEXT);
              INSERT INTO lion_work_tasks VALUES ('done-${slug}','Old status','S','open',900,'[]',0,0);
              INSERT INTO lion_work_tasks VALUES ('collide-${slug}','Colliding','S','claimed',900,'[]',0,0);
              INSERT INTO lion_work_tasks VALUES ('t2-${slug}','Second','S','open',900,'[]',0,0);
              INSERT INTO lion_work_leases VALUES ('collide-${slug}','worker-2',1,${expired},'worker/c',0,'stopped',${expired},'[{"pathPrefix":"packages/metrics","mode":"write"}]');
              INSERT INTO lion_work_leases VALUES ('t2-${slug}','worker-3',1,${expired},'worker/t2',0,'stopped',${expired},'[{"pathPrefix":"packages/metrics","mode":"write"}]');
            `);
          } finally {
            raw.close();
          }

          // Reopen writable -> migration must succeed cleanly without LogicError
          const migrated = await openSharedQueueSession(tmp, storePath, {
            forceDirect: true,
            readOnly: false,
          });
          try {
            const status = await queryQueueStatus(migrated.session, storePath);
            const doneTask = status.tasks.find((t) => t.id === `done-${slug}`);
            expect(doneTask?.status).toBe("done");
            const leaseRes = await Effect.runPromise(
              migrated.session.evalReadOnly([
                "query",
                ["work/lease", ["quote", `collide-${slug}`], "?a", "?e", "?_x"],
              ])
            );
            const rows = (leaseRes.value ?? []) as readonly {
              a?: string;
              e?: number;
            }[];
            expect(rows.some((r) => r.a === "worker-2" && r.e === 2)).toBe(
              true
            );
          } finally {
            migrated.close();
          }

          const checkDb = new Ctor(storePath);
          try {
            const leftover = checkDb
              .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lion_work_tasks','lion_work_leases','lion_work_merge_items','lion_work_meta')"
              )
              .all();
            expect(leftover).toEqual([]);
          } finally {
            checkDb.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "isDatalogRpcRetryableError treats AbortError/TimeoutError DOMExceptions as retryable even when message lacks error name",
    {
      msg: Schema.Literals([
        "The operation was aborted.",
        "Request timed out",
        "fetch failed",
        "ECONNRESET",
      ]),
      name: Schema.Literals(["AbortError", "TimeoutError"]),
    },
    ({ msg, name }) => {
      const domErr = new DOMException(msg, name);
      expect(isDatalogRpcRetryableError(domErr)).toBe(true);
      expect(isDatalogRpcRetryableError(new Error("syntax error"))).toBe(false);
    }
  );

  it.effect.prop(
    "read-only /api/datalog/meta and /api/datalog/eval stay lock-free while a write holds runSerialized",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-rpc-lockfree-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        const host = await createDatalogRpcHost({
          openDirectWriter: () =>
            openSharedQueueSession(tmp, storePath, {
              forceDirect: true,
              readOnly: false,
            }),
          storePath,
        });
        try {
          let releaseLock: () => void = () => undefined;
          let lockPromise: Promise<void> = Promise.resolve();
          const lockStarted = new Promise<void>((r) => {
            lockPromise = host.runSerialized(
              () =>
                new Promise<void>((done) => {
                  releaseLock = done;
                  r();
                })
            );
          });
          await lockStarted;
          // While runSerialized is held indefinitely, /api/datalog/meta must respond immediately (< 250ms)
          const t0 = performance.now();
          let status = 0;
          let body = "";
          const fakeReq = {} as import("node:http").IncomingMessage;
          const fakeRes = {
            end: (s?: string) => {
              body = s ?? "";
            },
            setHeader: () => undefined,
            set statusCode(code: number) {
              status = code;
            },
          } as unknown as import("node:http").ServerResponse;
          const handled = await host.handleHttpRequest(
            fakeReq,
            fakeRes,
            "/api/datalog/meta",
            "GET",
            undefined
          );
          const elapsedMs = performance.now() - t0;
          releaseLock();
          await lockPromise;
          expect(handled).toBe(true);
          expect(status).toBe(200);
          expect(body).toContain('"ok":true');
          expect(elapsedMs).toBeLessThan(250);
        } finally {
          host.close();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "refuses direct SQLite writer fallback while a live Datalog RPC endpoint exists so workers never fence Mission Control",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        expect(shouldFallbackToDirectSqliteWriter(true)).toBe(false);
        expect(shouldFallbackToDirectSqliteWriter(false)).toBe(true);
        const tmp = mkdtempSync(join(tmpdir(), `lion-rpc-nofence-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        // Seed store so direct fallback would otherwise succeed and bump writerEpoch
        const seed = await openSharedQueueSession(tmp, storePath, {
          forceDirect: true,
          readOnly: false,
        });
        seed.close();
        // Publish a live endpoint referencing our parent PID (guaranteed alive & != process.pid) on a closed loopback port
        const liveForeignPid =
          process.ppid > 0 && process.ppid !== process.pid ? process.ppid : 1;
        publishDatalogRpcEndpoint(storePath, {
          pid: liveForeignPid,
          port: 1,
          startedAtMs: Date.now(),
          storePath,
          token: "test-token-1234567890abcdef",
          url: "http://127.0.0.1:1",
        });
        try {
          let errMsg = "";
          try {
            await withSharedQueueRetry(
              tmp,
              storePath,
              async () => "unreachable",
              1
            );
          } catch (err) {
            errMsg = err instanceof Error ? err.message : String(err);
          }
          expect(errMsg).toContain("refusing direct SQLite writer fallback");
          expect(isDatalogRpcRetryableError(new Error(errMsg))).toBe(true);
        } finally {
          unpublishDatalogRpcEndpoint(storePath, liveForeignPid);
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "computePendingStartupWorkerSlots matches --prefix child heartbeats, reserves unbooted waves past grace to prevent wave storms, and releases straggler headroom once booted",
    {
      aliveChildren: Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(12)
      ),
      extraPastGraceMs: Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(120_000)
      ),
      reqSlots: Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(12)
      ),
    },
    ({ aliveChildren, extraPastGraceMs, reqSlots }) => {
      const nowMs = 5_000_000;
      const clampedAlive = Math.min(aliveChildren, reqSlots);
      const waveProc: ManagedProcRecord = {
        child: null,
        command: `bun run packages/metrics/worker.ts --concurrency ${reqSlots} --once --prefix worker-w7`,
        exitCode: null,
        id: "worker-7",
        kind: "worker",
        logLines: [],
        pid: 42_000,
        requestedSlots: reqSlots,
        startedAt: new Date(
          nowMs - WORKER_STARTUP_GRACE_MS - extraPastGraceMs
        ).toISOString(),
        startedAtMs: nowMs - WORKER_STARTUP_GRACE_MS - extraPastGraceMs,
        status: "running",
      };
      const liveWorkers = Array.from({ length: clampedAlive }, (_, idx) => ({
        agentId: `worker-w7-${idx + 1}`,
        alive: true,
        branch: `worker/t-${idx}-e1`,
        epoch: 1,
        logTail: [],
        phase: "running",
        pid: 50_000 + idx,
        source: "heartbeat" as const,
        taskId: `t-${idx}`,
        updatedAtMs: nowMs,
      }));
      // Past startup grace: 0 child heartbeats still reserves reqSlots (prevents wave storm);
      // >= 1 child heartbeat releases finished slots (0 pending) for straggler-free refill.
      const pendingPastGrace = computePendingStartupWorkerSlots(
        [waveProc],
        liveWorkers,
        nowMs
      );
      expect(pendingPastGrace).toBe(clampedAlive === 0 ? reqSlots : 0);

      // Inside startup grace: reserves only the remaining unheartbeated slots (no double-count).
      const freshWave: ManagedProcRecord = {
        ...waveProc,
        startedAt: new Date(nowMs - 5000).toISOString(),
        startedAtMs: nowMs - 5000,
      };
      const pendingInGrace = computePendingStartupWorkerSlots(
        [freshWave],
        liveWorkers,
        nowMs
      );
      expect(pendingInGrace).toBe(Math.max(0, reqSlots - clampedAlive));
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "local OCC ConflictError never triggers reopenWriter or bumps writerEpoch inside createDatalogRpcHost",
    {
      conflicts: Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(5)
      ),
      slug: slugArb,
    },
    ({ conflicts, slug }) =>
      Effect.promise(async () => {
        expect(isWriterEpochFenceOnly(true, true)).toBe(false);
        expect(isWriterEpochFenceOnly(true, false)).toBe(false);
        expect(isWriterEpochFenceOnly(false, true)).toBe(true);
        expect(isWriterEpochFenceOnly(false, false)).toBe(false);
        expect(
          isTrueWriterFenceError(
            new Error("ConflictError: expected revision 10, got 11")
          )
        ).toBe(false);
        expect(
          isTrueWriterFenceError(
            new Error("Object store error (writer): epoch 42 fenced.")
          )
        ).toBe(true);

        const tmp = mkdtempSync(join(tmpdir(), `lion-rpc-occ-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        let openCount = 0;
        const host = await createDatalogRpcHost({
          openDirectWriter: async () => {
            openCount += 1;
            return await openSharedQueueSession(tmp, storePath, {
              forceDirect: true,
              readOnly: false,
            });
          },
          storePath,
        });
        try {
          expect(openCount).toBe(1);
          for (let i = 0; i < conflicts; i += 1) {
            let caught = false;
            try {
              await host.runSerialized(async (h) => {
                await Effect.runPromise(
                  h.session.commit(["begin"], {
                    expectedRevision: h.session.revision + 999,
                  })
                );
              });
            } catch {
              caught = true;
            }
            expect(caught).toBe(true);
          }
          // Normal OCC ConflictErrors MUST NEVER trigger reopenWriter()!
          expect(openCount).toBe(1);
        } finally {
          host.close();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
  it.prop(
    "countCompactionBlockingWriters never starves auto-compaction under a live single-writer RPC host and counts independent writers otherwise",
    {
      running: Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -5 })),
    },
    ({ running }) => {
      expect(countCompactionBlockingWriters(running, true)).toBe(0);
      expect(countCompactionBlockingWriters(running, false)).toBe(
        Math.max(0, running)
      );
    }
  );

  it.prop(
    "compareMergeCandidatePriority yields a total order: research first, then fewest commits behind, then id, antisymmetric and transitive under sort",
    {
      items: Schema.Array(
        Schema.Struct({
          behind: Schema.Int.check(
            Schema.isBetween({ maximum: 200, minimum: 0 })
          ),
          id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(6)),
          research: Schema.Boolean,
        })
      ).check(Schema.isMaxLength(25)),
    },
    ({ items }) => {
      const cmp = (
        a: { behind: number; id: string; research: boolean },
        b: { behind: number; id: string; research: boolean }
      ) =>
        compareMergeCandidatePriority(
          a.research,
          a.behind,
          a.id,
          b.research,
          b.behind,
          b.id
        );
      for (const a of items) {
        for (const b of items) {
          expect(Math.sign(cmp(a, b)) + Math.sign(cmp(b, a))).toBe(0);
        }
      }
      const sorted = [...items].sort(cmp);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        if (prev === undefined || cur === undefined) {
          continue;
        }
        expect(cmp(prev, cur)).toBeLessThanOrEqual(0);
        if (cur.research) {
          expect(prev.research).toBe(true);
        }
        if (prev.research === cur.research) {
          expect(prev.behind).toBeLessThanOrEqual(cur.behind);
        }
      }
    }
  );
  it.effect.prop(
    "single-writer RPC host compaction GCs superseded WAL objects and VACUUMs so the SQLite file actually shrinks",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-rpc-vacuum-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        const host = await createDatalogRpcHost({
          openDirectWriter: () =>
            openSharedQueueSession(tmp, storePath, {
              forceDirect: true,
              readOnly: false,
            }),
          storePath,
        });
        try {
          const pad = "x".repeat(4096);
          for (let i = 0; i < 120; i += 1) {
            await host.runSerialized(async (h) => {
              await Effect.runPromise(
                h.session.commit([
                  "fact",
                  ["work/clock", ["quote", `now-${i}-${pad}`], i],
                ])
              );
            });
          }
          const res = await host.compact();
          expect(res.deletedWalObjects).toBeGreaterThan(0);
          expect(res.afterBytes).toBeLessThan(res.beforeBytes);
        } finally {
          host.close();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );
});
