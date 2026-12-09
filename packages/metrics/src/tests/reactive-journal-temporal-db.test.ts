import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { MemoryJournalStore } from "@lionlang/core/logic/journal";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { serveBuiltRepl } from "../../../cli/src/ui-commands.ts";
import { parseQueueArgs } from "../../queue.ts";
import {
  openRepoBrain,
  projectDbPermissionsForRole,
  queryWorkChangesSince,
  queryWorkTaskPull,
  watchProjectDbTasks,
} from "../mcp-repo.ts";
import { startOpsServer } from "../ops-server.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import { runQueueCli } from "../queue-cli.ts";
import {
  canRoleRefreshDerivedFacts,
  clampCompactEvery,
  clampDiskCacheMaxBytes,
  clampOpsAdmissionConcurrency,
  clampOpsAdmissionQueueDepth,
  clampSpillThreshold,
  normalizeProjectDbRole,
  normalizeTemporalTxCutoff,
} from "../reactive-journal-kernel.ts";
import {
  loadResearchLedgerFromSqlite,
  readResearchLedgerSnapshotAsync,
  recordResearchLedgerEntrySqlite,
  resolveResearchLedgerSqlitePath,
} from "../research-ledger.ts";
import { harvestDiscoveryChannels } from "../research-scout.ts";
import { REPOSITORY } from "../sources.ts";
import { enqueueWorkTask } from "../work-queue.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

describe("reactive journal, temporal db/pull & db/since, role ACLs, cache consolidation, and shared HTTP admission", () => {
  it.prop(
    "reactive-journal-kernel bounds hold universally across arbitrary inputs",
    {
      bytes: intBetween(-500_000, 500_000_000),
      compact: intBetween(-50, 5000),
      conc: intBetween(-10, 200),
      isReplica: Arbitrary.schema(Schema.Boolean),
      qDepth: intBetween(-10, 500),
      roleRaw: segArb,
      spill: intBetween(-50, 250_000),
      tx: intBetween(-100, 5000),
    },
    ({ bytes, compact, conc, isReplica, qDepth, roleRaw, spill, tx }) => {
      const c = clampCompactEvery(isReplica, compact);
      if (isReplica) {
        expect(c).toBe(0);
      } else {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1000);
      }

      const s = clampSpillThreshold(isReplica, spill);
      if (isReplica) {
        expect(s).toBe(0);
      } else if (spill <= 0) {
        expect(s).toBe(0);
      } else {
        expect(s).toBeGreaterThanOrEqual(100);
        expect(s).toBeLessThanOrEqual(100_000);
      }

      const maxB = clampDiskCacheMaxBytes(bytes);
      expect(maxB).toBeGreaterThanOrEqual(65_536);
      expect(maxB).toBeLessThanOrEqual(268_435_456);

      const maxC = clampOpsAdmissionConcurrency(conc);
      expect(maxC).toBeGreaterThanOrEqual(1);
      expect(maxC).toBeLessThanOrEqual(64);

      const maxQ = clampOpsAdmissionQueueDepth(qDepth);
      expect(maxQ).toBeGreaterThanOrEqual(0);
      expect(maxQ).toBeLessThanOrEqual(256);

      const normTx = normalizeTemporalTxCutoff(tx);
      expect(normTx).toBeGreaterThanOrEqual(0);
      if (tx >= 0) {
        expect(normTx).toBe(tx);
      }

      const normRole = normalizeProjectDbRole(roleRaw);
      expect(["admin", "conductor", "evaluator", "worker"]).toContain(normRole);
      expect(canRoleRefreshDerivedFacts("admin")).toBe(true);
      expect(canRoleRefreshDerivedFacts("worker")).toBe(false);
      expect(canRoleRefreshDerivedFacts("conductor")).toBe(false);
      expect(canRoleRefreshDerivedFacts("evaluator")).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "enforces live projectDbPermissionsForRole ACLs, db/pull, db/since, and watchQuery on Project DB sessions",
    {
      taskSuffix: segArb,
      titleSeed: segArb,
    },
    ({ taskSuffix, titleSeed }) =>
      Effect.promise(async () => {
        const store = new MemoryJournalStore();
        const adminSession = await Effect.runPromise(
          openRepoBrain({
            compactEvery: 20,
            fast: true,
            includeDocs: false,
            includeHistory: false,
            includeImprovement: false,
            includeMessageRules: false,
            includePolicyFacts: false,
            includeReach: false,
            includeResearch: false,
            mcpOptions: { store },
            repoRoot: REPOSITORY,
            role: "admin",
            spillThreshold: 5000,
          })
        );

        const initialSince = await Effect.runPromise(
          queryWorkChangesSince(adminSession, 0)
        );
        const baselineTx = initialSince.latestTx;

        const watchedDeltas: {
          readonly added: number;
          readonly total: number;
        }[] = [];
        const watcher = await Effect.runPromise(
          watchProjectDbTasks(adminSession, (d) => {
            watchedDeltas.push({
              added: d.added.length,
              total: d.answers.length,
            });
          })
        );

        try {
          const taskId = `rt-${taskSuffix}`;
          const title = `Reactive task ${titleSeed}`;
          await enqueueWorkTask(adminSession, {
            createdAtMs: 1_700_000_000_000,
            id: taskId,
            magnitude: "S",
            title,
          });

          // watchQuery pushed the reactive delta on commit
          expect(watchedDeltas.some((d) => d.added > 0)).toBe(true);

          // db/pull declaratively projects the work/task entity
          const pulled = await Effect.runPromise(
            queryWorkTaskPull(adminSession, taskId)
          );
          expect(pulled.entity).not.toBeNull();
          expect(pulled.entity?.id).toBe(taskId);
          expect(pulled.entity?.title).toBe(title);

          // db/since returns tasks added strictly after baselineTx
          const sinceRes = await Effect.runPromise(
            queryWorkChangesSince(adminSession, baselineTx)
          );
          expect(sinceRes.latestTx).toBeGreaterThan(baselineTx);
          expect(sinceRes.tasks.some((t) => t.id === taskId)).toBe(true);

          // Non-admin worker role enforces live DatabasePermissions ACLs
          const workerSession = await Effect.runPromise(
            openRepoBrain({
              fast: true,
              includeDocs: false,
              includeHistory: false,
              includeImprovement: false,
              includeMessageRules: false,
              includePolicyFacts: false,
              includeReach: false,
              includeResearch: false,
              mcpOptions: { store },
              repoRoot: REPOSITORY,
              role: "worker",
            })
          );
          expect(workerSession.permissions).toEqual(
            projectDbPermissionsForRole("worker")
          );
          // Worker cannot mutate schema or forbidden relations (e.g. work/clock)
          const forbidden = await Effect.runPromise(
            Effect.result(
              workerSession.commit([
                "fact",
                ["work/clock", ["quote", "now"], 999_999],
              ])
            )
          );
          expect(forbidden._tag).toBe("Failure");
        } finally {
          watcher.stop();
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "queue pull, queue since, and persistent ReadReplica syncReplica() watch run over shared SQLite WAL",
    {
      taskSuffix: segArb,
    },
    ({ taskSuffix }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-reactive-queue-"));
        const storePath = join(tmp, "shared-project.sqlite");
        try {
          const taskId = `q-${taskSuffix}`;
          await runQueueCli({
            ...parseQueueArgs([
              "enqueue",
              taskId,
              "--title",
              `Temporal queue ${taskSuffix}`,
              "--mag",
              "S",
              "--store",
              storePath,
              "--json",
            ]),
            repoRoot: REPOSITORY,
          });

          const pulled = (await runQueueCli({
            ...parseQueueArgs(["pull", taskId, "--store", storePath, "--json"]),
            repoRoot: REPOSITORY,
          })) as { readonly entity: Record<string, unknown> | null };
          expect(pulled.entity?.id).toBe(taskId);

          const since = (await runQueueCli({
            ...parseQueueArgs([
              "since",
              "--tx",
              "0",
              "--store",
              storePath,
              "--json",
            ]),
            repoRoot: REPOSITORY,
          })) as { readonly tasks: readonly Record<string, unknown>[] };
          expect(since.tasks.some((t) => t.id === taskId)).toBe(true);

          const watchOut = (await runQueueCli({
            ...parseQueueArgs([
              "watch",
              "--interval",
              "100",
              "--iterations",
              "2",
              "--store",
              storePath,
              "--json",
            ]),
            repoRoot: REPOSITORY,
          })) as { readonly iterations: number };
          expect(watchOut.iterations).toBe(2);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "research-scout caches HTTP responses via DiskCachedObjectStore and research-ledger persists durably via SqliteObjectStore ReadReplica",
    {
      costCents: intBetween(10, 500),
      slug: segArb,
    },
    ({ costCents, slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-cache-ledger-"));
        try {
          // 1. DiskCachedObjectStore in research-scout avoids duplicate upstream HTTP calls
          let fetchCalls = 0;
          const mockFetch = (() => {
            fetchCalls += 1;
            return Promise.resolve(
              new Response(
                JSON.stringify([
                  {
                    created_at: "2026-12-07T00:00:00Z",
                    short_id: slug,
                    tags: ["plt"],
                    title: `Scout paper ${slug}`,
                    url: `https://example.org/${slug}`,
                  },
                ]),
                { status: 200 }
              )
            );
          }) as unknown as typeof fetch;

          const cacheDir = join(tmp, "scout-cache");
          const first = await harvestDiscoveryChannels({
            cacheDir,
            cacheMaxBytes: 1_048_576,
            channels: ["lobsters"],
            disableSemanticDedup: true,
            fetchFn: mockFetch,
            limitPerChannel: 5,
            repoRoot: tmp,
            sleepFn: async () => undefined,
          });
          const second = await harvestDiscoveryChannels({
            cacheDir,
            cacheMaxBytes: 1_048_576,
            channels: ["lobsters"],
            disableSemanticDedup: true,
            fetchFn: mockFetch,
            limitPerChannel: 5,
            repoRoot: tmp,
            sleepFn: async () => undefined,
          });
          expect(first.leads.length).toBe(1);
          expect(second.leads.length).toBe(1);
          expect(fetchCalls).toBe(1);

          // 2. SqliteObjectStore + JournaledDatabase in research-ledger
          const ledgerJson = join(tmp, "ledger.json");
          const sqlitePath = resolveResearchLedgerSqlitePath(ledgerJson);
          await recordResearchLedgerEntrySqlite(ledgerJson, {
            branchName: `research/auto/20261207-${slug}`,
            channel: "autonomous-execute",
            costCents,
            dateCompact: "20261207",
            domain: "pl_compilers",
            id: `run-${slug}`,
            level: "system",
            outcome: "promote_to_deep_dive",
            promoted: true,
            tokens: 1200,
            weekKey: "2026-W50",
          });
          const sqliteEntries = await loadResearchLedgerFromSqlite(sqlitePath);
          expect(sqliteEntries.some((e) => e.id === `run-${slug}`)).toBe(true);
          const snap = await readResearchLedgerSnapshotAsync(
            ledgerJson,
            "20261207",
            3
          );
          expect(snap.spentTodayCents).toBe(costCents);
          expect(snap.recentPromotions).toEqual([1]);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "shared @lionlang/cli admission/readBody/HTTP timeout helpers work across ops-server and serveBuiltRepl",
    {
      seed: segArb,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-shared-http-"));
        const replDir = join(tmp, "repl");
        writeFileSync(join(tmp, "dummy"), seed, "utf8");
        const storePath = join(tmp, "ops.sqlite");
        const opsHandle = await startOpsServer({
          autoDrainWorkers: false,
          autoLandBranches: false,
          autoUpgradeOnCodeChange: false,
          includeInitialRoadmap: false,
          passiveMirror: true,
          pollIntervalMs: 0,
          port: 0,
          repoRoot: REPOSITORY,
          researchIntervalMin: 0,
          storePath,
          tokenPath: join(tmp, "ops.token"),
        });
        let replServer: Awaited<ReturnType<typeof serveBuiltRepl>> | undefined;
        try {
          // ops-server enforces loopback admission + FairSemaphore on POST /api/ops/action
          const actRes = await fetch(`${opsHandle.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { tab: "queue", type: "set-tab" },
              value: "queue",
            }),
            headers: {
              Authorization: `Bearer ${opsHandle.authToken}`,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(actRes.status).toBe(200);
          expect(opsHandle.server.headersTimeout).toBe(5000);
          expect(opsHandle.server.maxConnections).toBe(64);

          // serveBuiltRepl binds cleanly via listenHttpServer + applyLoopbackHttpTimeouts and rejects oversized /api/typesafe/v1/systemone via shared readBody
          replServer = await serveBuiltRepl(
            pathToFileURL(replDir),
            "127.0.0.1",
            0
          );
          const addr = replServer.address();
          const port =
            addr !== null && typeof addr === "object" ? addr.port : 0;
          const oversize = "x".repeat(300_000);
          const proxyRes = await fetch(
            `http://127.0.0.1:${port}/api/typesafe/v1/systemone`,
            {
              body: oversize,
              headers: {
                Authorization: "Bearer test-key",
                "Content-Type": "application/json",
              },
              method: "POST",
            }
          );
          expect(proxyRes.status).toBe(413);
        } finally {
          await opsHandle.close();
          if (replServer !== undefined) {
            await new Promise<void>((resolve) =>
              replServer?.close(() => resolve())
            );
          }
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("formal and TLA+ proof shards evaluate cleanly and are auto-discovered by Mission Control", () => {
    for (const rel of [
      "packages/metrics/ops/proofs/reactive-journal-temporal-db.formal.lion.json",
      "packages/metrics/ops/proofs/reactive-journal-temporal-db.tla.lion.json",
    ]) {
      const program = JSON.parse(readFileSync(join(REPOSITORY, rel), "utf8"));
      const checks = Effect.runSync(run(program, stdlib)) as readonly {
        readonly holds: boolean;
        readonly name: string;
        readonly valid: boolean;
      }[];
      expect(checks.length).toBeGreaterThanOrEqual(4);
      for (const c of checks) {
        expect(c.holds).toBe(true);
        expect(c.valid).toBe(true);
      }
    }
    const discovered = runOpsFormalVerification(REPOSITORY, false);
    expect(
      discovered.some(
        (c) =>
          c.name === "reactive-db:replica_zero_writes_and_bounds" &&
          c.holds &&
          c.valid
      )
    ).toBe(true);
    expect(
      discovered.some(
        (c) =>
          c.name === "tla:swmr_replica_and_admission_safety" &&
          c.holds &&
          c.valid
      )
    ).toBe(true);
  });
});
