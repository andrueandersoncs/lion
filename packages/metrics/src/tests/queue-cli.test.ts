import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  ObjectStoreJournalStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Schema } from "effect";
import { SqliteObjectStore } from "../../../cli/src/storage.ts";
import { parseProjectPrimeArgs } from "../../project-prime.ts";
import { parseQueueArgs } from "../../queue.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  isTransientWalFenceError,
  openRepoBrain,
  queryWorkPreflight,
} from "../mcp-repo.ts";
import { resolveSharedProjectDbPath } from "../project-db-collectors.ts";
import {
  clampLeaseTtlMs,
  clampOccRetries,
  clampWatchIntervalMs,
  extractTaskScopeSpecs,
  formatQueueWatchFrame,
  openSharedQueueSession,
  parseScopeSpecs,
  type QueueStatusSnapshot,
  runQueueCli,
  withSharedQueueRetry,
} from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { enqueueWorkTask, type WorkLeaseReceipt } from "../work-queue.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const git = (cwd: string, args: readonly string[]): void => {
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
};

describe("bun run queue live CLI over shared SQLite Project DB", () => {
  it.prop(
    "clamping, scope parsing, strict flag validation, and shared git-common-dir DB resolution hold",
    {
      dir: segArb,
      retries: intBetween(-5, 64),
      ttl: intBetween(-100, 100_000_000),
    },
    ({ dir, retries, ttl }) => {
      const clampedTtl = clampLeaseTtlMs(ttl);
      expect(clampedTtl).toBeGreaterThanOrEqual(1000);
      expect(clampedTtl).toBeLessThanOrEqual(86_400_000);

      const clampedRetries = clampOccRetries(retries);
      expect(clampedRetries).toBeGreaterThanOrEqual(1);
      expect(clampedRetries).toBeLessThanOrEqual(16);

      const clampedWatch = clampWatchIntervalMs(ttl);
      expect(clampedWatch).toBeGreaterThanOrEqual(100);
      expect(clampedWatch).toBeLessThanOrEqual(60_000);

      expect(
        extractTaskScopeSpecs(
          `Fix ${dir} [scope:write:packages/${dir},read:policy/] cleanly`
        )
      ).toEqual([`write:packages/${dir},read:policy/`]);

      const scopes = parseScopeSpecs([
        `write:packages/${dir},read:docs-model/${dir}`,
        `policy/${dir}`,
      ]);
      expect(scopes).toEqual([
        { mode: "write", pathPrefix: `packages/${dir}` },
        { mode: "read", pathPrefix: `docs-model/${dir}` },
        { mode: "write", pathPrefix: `policy/${dir}` },
      ]);

      const parsed = parseQueueArgs([
        "claim",
        "--next",
        "--agent",
        `a-${dir}`,
        "--bogus",
      ]);
      expect(parsed.command).toBe("claim");
      expect(parsed.next).toBe(true);
      expect(parsed.agentId).toBe(`a-${dir}`);
      expect(parsed.unknownFlags).toContain("bogus");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "shares one SQLite WAL across linked git worktrees and drives full enqueue -> claim --next -> clock -> reclaim -> complete -> status lifecycle",
    {
      agentSeed: segArb,
      ttlMs: intBetween(1000, 5000),
    },
    ({ agentSeed, ttlMs }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-queue-cli-"));
        const mainRepo = join(tmp, "repo");
        const linkedWt = join(tmp, "wt-1");
        try {
          git(tmp, ["init", "-b", "main", mainRepo]);
          git(mainRepo, ["config", "user.email", "test@lion.dev"]);
          git(mainRepo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(mainRepo, "README.md"), "hello\n", "utf8");
          git(mainRepo, ["add", "README.md"]);
          git(mainRepo, ["commit", "-m", "init"]);
          git(mainRepo, ["worktree", "add", "-b", "worker-1", linkedWt]);

          // Both main repo and linked worktree resolve to the EXACT same shared SQLite path inside git-common-dir (immune to inherited LION_PROJECT_DB)
          const savedProjectDb = process.env.LION_PROJECT_DB;
          Reflect.deleteProperty(process.env, "LION_PROJECT_DB");
          try {
            const mainDb = resolveSharedProjectDbPath(mainRepo);
            const wtDb = resolveSharedProjectDbPath(linkedWt);
            expect(realpathSync(join(mainDb, ".."))).toBe(
              realpathSync(join(wtDb, ".."))
            );
            expect(mainDb.endsWith("lion-project.sqlite")).toBe(true);
          } finally {
            if (savedProjectDb === undefined) {
              Reflect.deleteProperty(process.env, "LION_PROJECT_DB");
            } else {
              process.env.LION_PROJECT_DB = savedProjectDb;
            }
          }

          const storePath = join(tmp, "shared-project.sqlite");
          const runCmd = (argv: readonly string[]) =>
            runQueueCli({
              ...parseQueueArgs([...argv, "--store", storePath, "--json"]),
              repoRoot: REPOSITORY,
            });

          await runCmd([
            "enqueue",
            "t1",
            "--title",
            "Core fix",
            "--mag",
            "S",
            "--now",
            "1000",
          ]);
          await runCmd([
            "enqueue",
            "t2",
            "--title",
            "Follow-up",
            "--mag",
            "M",
            "--blocked-by",
            "t1",
            "--now",
            "1001",
          ]);

          const a1 = `w1-${agentSeed}`;
          const a2 = `w2-${agentSeed}`;
          const claim1 = (await runCmd([
            "claim",
            "--next",
            "--agent",
            a1,
            "--scope",
            "write:packages/core",
            "--ttl",
            String(ttlMs),
            "--now",
            "2000",
          ])) as WorkLeaseReceipt;
          expect(claim1.taskId).toBe("t1");
          expect(claim1.epoch).toBe(1);

          // Cross-session visibility: opening RepoBrain on the same shared WAL surfaces peer directory prefix lock in work/preflight
          const primeArgs = parseProjectPrimeArgs([
            "--fast",
            "--ephemeral",
            "--files",
            "packages/core/src/logic/journal.ts",
          ]);
          expect(primeArgs.ephemeral).toBe(true);
          expect(primeArgs.unknownFlags).toEqual([]);
          const peerSqlite = await Effect.runPromise(
            SqliteObjectStore.open(storePath)
          );
          try {
            const peerJournal = await Effect.runPromise(
              openObjectStoreJournal(peerSqlite, "project-db/")
            );
            const peerSession = await Effect.runPromise(
              openRepoBrain({
                fast: true,
                hashPaths: ["packages/core/src/logic/journal.ts"],
                includeDocs: false,
                includeHistory: false,
                includeImprovement: false,
                includeMessageRules: false,
                includePolicyFacts: false,
                includeReach: false,
                includeResearch: false,
                mcpOptions: {
                  objectStoreJournal: peerJournal,
                  store: peerJournal,
                },
                repoRoot: REPOSITORY,
              })
            );
            const preflight = await Effect.runPromise(
              queryWorkPreflight(peerSession, [
                "packages/core/src/logic/journal.ts",
              ])
            );
            expect(
              preflight.some(
                (f) =>
                  f.kind === "active_lock" && f.ref === "t1" && f.detail === a1
              )
            ).toBe(true);
          } finally {
            peerSqlite.close();
          }

          // No more claimable tasks right now (t1 leased, t2 blocked)
          const claimNone = await runCmd([
            "claim",
            "--next",
            "--agent",
            a2,
            "--now",
            "2100",
          ]);
          expect(claimNone).toBeUndefined();

          // Advance conductor clock past lease expiry -> a2 reclaims at epoch 2
          await runCmd(["clock", "--now", String(2000 + ttlMs + 50)]);
          const claim2 = (await runCmd([
            "claim",
            "--next",
            "--agent",
            a2,
            "--scope",
            "write:packages/cli",
            "--ttl",
            String(ttlMs),
            "--now",
            String(2000 + ttlMs + 60),
          ])) as WorkLeaseReceipt;
          expect(claim2.taskId).toBe("t1");
          expect(claim2.epoch).toBe(2);

          // Complete t1 -> unlocks t2
          await runCmd([
            "complete",
            "t1",
            "--agent",
            a2,
            "--epoch",
            String(claim2.epoch),
          ]);
          await runCmd([
            "enqueue-merge",
            "m1",
            "--branch",
            "worker-1",
            "--base",
            "aaa111",
            "--head",
            "bbb222",
            "--epoch",
            "2",
          ]);
          const snap = (await runCmd(["status"])) as QueueStatusSnapshot;
          expect(snap.claimable.map((c) => c.taskId)).toEqual(["t2"]);
          expect(snap.mergeItems.length).toBe(1);

          const watchOut = (await runCmd([
            "watch",
            "--interval",
            "100",
            "--iterations",
            "2",
          ])) as {
            readonly frames: readonly QueueStatusSnapshot[];
            readonly iterations: number;
          };
          expect(watchOut.iterations).toBe(2);
          expect(watchOut.frames.length).toBe(2);
          const rendered = formatQueueWatchFrame(snap, 1);
          expect(rendered).toContain("[watch #1]");
          expect(rendered).toContain("merge: m1");
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "read-only queue status/watch never bumps writerEpoch or fences active writers, while withSharedQueueRetry recovers from transient peer epoch fencing",
    {
      taskSuffix: segArb,
      writerEpochNum: intBetween(1, 500),
    },
    ({ taskSuffix, writerEpochNum }) =>
      Effect.promise(async () => {
        expect(
          isTransientWalFenceError(
            new Error(`LogicError: Writer epoch ${writerEpochNum} is fenced.`)
          )
        ).toBe(true);
        expect(
          isTransientWalFenceError(
            new Error(
              `LogicError: Object store error (writer): epoch ${writerEpochNum} fenced.`
            )
          )
        ).toBe(true);
        expect(
          isTransientWalFenceError(
            new Error(
              "LogicError: Object store error (manifest): CAS update failed after maximum retries."
            )
          )
        ).toBe(true);
        expect(
          isTransientWalFenceError(new Error("Unknown queue command"))
        ).toBe(false);

        const tmp = mkdtempSync(join(tmpdir(), "lion-queue-ro-fence-"));
        const storePath = join(tmp, "shared-project.sqlite");
        try {
          // Initialize DB via an active writer and capture manifest state
          const writerSqlite = await Effect.runPromise(
            SqliteObjectStore.open(storePath)
          );
          try {
            const writerJournal = await Effect.runPromise(
              openObjectStoreJournal(writerSqlite, "project-db/")
            );
            const writerSession = await Effect.runPromise(
              openRepoBrain({
                fast: true,
                includeDocs: false,
                includeHistory: false,
                includeImprovement: false,
                includeMessageRules: false,
                includePolicyFacts: false,
                includeReach: false,
                includeResearch: false,
                mcpOptions: {
                  objectStoreJournal: writerJournal,
                  store: writerJournal,
                },
                repoRoot: REPOSITORY,
                skipRefreshIfInitialized: true,
              })
            );
            await enqueueWorkTask(writerSession, {
              createdAtMs: 1000,
              id: `init-${taskSuffix}`,
              magnitude: "S",
              title: "Initial task",
            });
            const before = await Effect.runPromise(
              writerJournal.readLatestManifest()
            );

            // Read-only status & watch MUST NOT bump writerEpoch or manifestId
            const statusSnap = (await runQueueCli(
              parseQueueArgs(["status", "--store", storePath, "--json"])
            )) as QueueStatusSnapshot;
            expect(statusSnap.tasks.length).toBe(1);
            const roHandle = await openSharedQueueSession(
              REPOSITORY,
              storePath,
              { readOnly: true }
            );
            roHandle.close();

            const afterRo = await Effect.runPromise(
              writerJournal.readLatestManifest()
            );
            expect(afterRo.writerEpoch).toBe(before.writerEpoch);
            expect(afterRo.manifestId).toBe(before.manifestId);
            expect(afterRo.latestRevision).toBe(before.latestRevision);

            // Active writer is NOT fenced by the read-only observers and commits cleanly
            await enqueueWorkTask(writerSession, {
              createdAtMs: 1001,
              id: `still-active-${taskSuffix}`,
              magnitude: "S",
              title: "Post-status task",
            });
          } finally {
            writerSqlite.close();
          }

          // Simulate a peer bumping writerEpoch mid-operation: withSharedQueueRetry must recover
          let attempts = 0;
          const retryRev = await withSharedQueueRetry(
            REPOSITORY,
            storePath,
            async (handle) => {
              attempts += 1;
              if (attempts === 1) {
                const peerSqlite = await Effect.runPromise(
                  SqliteObjectStore.open(storePath)
                );
                try {
                  await Effect.runPromise(
                    openObjectStoreJournal(peerSqlite, "project-db/")
                  );
                } finally {
                  peerSqlite.close();
                }
              }
              return await enqueueWorkTask(handle.session, {
                createdAtMs: 1002,
                id: `retried-${taskSuffix}`,
                magnitude: "S",
                title: "Recovered after fence",
              });
            }
          );
          expect(attempts).toBe(2);
          expect(retryRev).toBeGreaterThan(0);

          // Non-transient errors fail immediately on attempt 1 without retrying
          let badAttempts = 0;
          await expect(
            withSharedQueueRetry(REPOSITORY, storePath, () => {
              badAttempts += 1;
              return Promise.reject(
                new Error("deterministic semantic validation failure")
              );
            })
          ).rejects.toThrow("deterministic semantic validation failure");
          expect(badAttempts).toBe(1);

          // Verify replica journal reads all 3 committed tasks
          const roSqlite = await Effect.runPromise(
            SqliteObjectStore.open(storePath)
          );
          try {
            const roJournal = new ObjectStoreJournalStore(
              roSqlite,
              "project-db/"
            );
            const finalManifest = await Effect.runPromise(
              roJournal.readLatestManifest()
            );
            expect(finalManifest.latestRevision).toBe(retryRev);
          } finally {
            roSqlite.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
