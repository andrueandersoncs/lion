/**
 * Property-based tests for shared <storePath>.merge.lock coordination between
 * bun run merge-main and bun run merge-queue, plus --via-merge-queue parsing.
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { parseMergeMainArgs } from "../merge-main.ts";
import { isExternalMergeQueueLockActive } from "../merge-queue-cli.ts";
import { decideSharedMergeLockWaitAction } from "../merge-queue-lock-kernel.ts";
import {
  acquireSharedMergeLockBlocking,
  inspectSharedMergeLock,
  releaseOwnedSharedMergeLock,
  resolveSharedMergeLockPath,
} from "../shared-merge-lock.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("shared merge-main / merge-queue lock coordination", () => {
  it.prop(
    "decideSharedMergeLockWaitAction strictly enforces fail-closed mutual exclusion on live fresh locks and reclaims dead or expired locks",
    {
      lockAgeMs: int(0, 10),
      lockExists: boolArb,
      maxWaitMs: int(0, 10),
      ownerAlive: boolArb,
      staleMs: int(1, 10),
      waitedMs: int(0, 12),
    },
    ({ lockAgeMs, lockExists, maxWaitMs, ownerAlive, staleMs, waitedMs }) => {
      const action = decideSharedMergeLockWaitAction(
        lockExists,
        ownerAlive,
        lockAgeMs,
        staleMs,
        waitedMs,
        maxWaitMs
      );
      if (!lockExists) {
        expect(action).toBe("acquire");
      } else if (!ownerAlive || lockAgeMs >= staleMs) {
        expect(action).toBe("reclaim_stale");
      } else if (waitedMs >= maxWaitMs) {
        expect(action).toBe("timeout_busy");
      } else {
        expect(action).toBe("wait");
      }
    },
    { arbitrary: { runs: 150 } }
  );

  it.prop(
    "acquireSharedMergeLockBlocking acquires free locks, reclaims dead-PID locks, fails closed against live holders, protects foreign PIDs on release, and matches isExternalMergeQueueLockActive path",
    {
      holder: Arbitrary.schema(Schema.Literals(["merge-main", "merge-queue"])),
      useLiveParentPid: boolArb,
    },
    ({ holder, useLiveParentPid }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-shared-merge-lock-"));
      try {
        const storePath = join(dir, "lion-project.sqlite");
        const lockPath = resolveSharedMergeLockPath(dir, storePath);
        expect(lockPath).toBe(`${storePath}.merge.lock`);

        // 1. Free lock acquisition and owner-verified release
        const handle = acquireSharedMergeLockBlocking({
          holder,
          lockPath,
          pollMs: 10,
          waitMs: 50,
        });
        expect(handle.acquired).toBe(true);
        expect(handle.holderPid).toBe(process.pid);
        expect(existsSync(lockPath)).toBe(true);
        const info = inspectSharedMergeLock(lockPath);
        expect(info.exists).toBe(true);
        expect(info.alive).toBe(true);
        expect(info.pid).toBe(process.pid);
        expect(info.holder).toBe(holder);
        handle.release();
        expect(existsSync(lockPath)).toBe(false);

        // 2. Dead-PID lock is reclaimed immediately
        writeFileSync(
          lockPath,
          JSON.stringify({
            holder: "merge-queue",
            pid: 999_999_991,
            startedAtMs: Date.now(),
          }),
          "utf8"
        );
        const reclaimed = acquireSharedMergeLockBlocking({
          holder: "merge-main",
          lockPath,
          pollMs: 10,
          waitMs: 50,
        });
        expect(reclaimed.acquired).toBe(true);
        expect(reclaimed.holderPid).toBe(process.pid);
        reclaimed.release();

        // 3. Live external PID blocks fail-closed until timeout and is visible to isExternalMergeQueueLockActive
        const foreignPid = useLiveParentPid ? process.ppid : process.pid;
        writeFileSync(
          lockPath,
          JSON.stringify({
            holder: "merge-queue",
            pid: foreignPid,
            startedAtMs: Date.now(),
          }),
          "utf8"
        );
        if (useLiveParentPid && process.ppid !== process.pid) {
          expect(isExternalMergeQueueLockActive(dir, storePath)).toBe(true);
          // Releasing as our PID MUST NOT unlink another live PID's lock
          releaseOwnedSharedMergeLock(lockPath);
          expect(existsSync(lockPath)).toBe(true);
        }
        const blocked = acquireSharedMergeLockBlocking({
          holder: "merge-main",
          lockPath,
          pollMs: 15,
          waitMs: 40,
        });
        expect(blocked.acquired).toBe(false);
        expect(blocked.holderPid).toBe(foreignPid);
        expect(
          JSON.parse(readFileSync(lockPath, "utf8")) as {
            readonly pid: number;
          }
        ).toEqual(expect.objectContaining({ pid: foreignPid }));
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "parseMergeMainArgs parses --via-merge-queue cleanly alongside --check, --continue, and --wait",
    {
      check: boolArb,
      cont: boolArb,
      viaMq: boolArb,
      waitSec: int(1, 300),
    },
    ({ check, cont, viaMq, waitSec }) => {
      const argv: string[] = ["--wait", String(waitSec)];
      if (check) {
        argv.push("--check");
      }
      if (cont) {
        argv.push("--continue");
      }
      if (viaMq) {
        argv.push("--via-merge-queue");
      }
      const parsed = parseMergeMainArgs(argv);
      expect(parsed.checkOnly).toBe(check);
      expect(parsed.continueMerge).toBe(cont);
      expect(parsed.viaMergeQueue).toBe(viaMq);
      expect(parsed.waitSeconds).toBe(waitSec);
    },
    { arbitrary: { runs: 60 } }
  );
});
