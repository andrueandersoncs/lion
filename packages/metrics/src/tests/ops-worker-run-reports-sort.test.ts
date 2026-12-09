/**
 * Property-based tests for newest-first Worker Run Report sorting by
 * `finishedAt` / `mtimeMs` (replacing lexicographic filename ordering so
 * recent `a`–`q` runs are never crowded out by older `r`–`z` runs).
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  compareWorkerRunRecency,
  parseWorkerRunFinishedAtMs,
  readWorkerRunReports,
  resolveWorkerRunSortTimestampMs,
} from "../ops-snapshot.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { enqueueWorkTask } from "../work-queue.ts";
import { resolveSharedWorkerRunsDir, runWorkerPool } from "../worker-cli.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const LOW_PREFIXES = [
  "add",
  "autofit",
  "build",
  "check",
  "docs",
  "extract",
  "fix",
  "guard",
  "improve",
  "merge",
  "ops",
  "proof",
  "queue",
] as const;

const HIGH_PREFIXES = [
  "refactor",
  "res",
  "ship",
  "task",
  "update",
  "verify",
  "zeta",
] as const;

const lowPrefixArb = Arbitrary.schema(Schema.Literals(LOW_PREFIXES));

const highPrefixArb = Arbitrary.schema(Schema.Literals(HIGH_PREFIXES));

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const git = (cwd: string, args: readonly string[]): string => {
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

describe("ops-snapshot Worker Run Reports newest-first sorting", () => {
  it.prop(
    "resolveWorkerRunSortTimestampMs and compareWorkerRunRecency satisfy precedence, newest-first dominance, reflexivity, antisymmetry, range, and transitivity",
    {
      aFinishedAtMs: intBetween(-500, 10_000),
      aMtimeMs: intBetween(-500, 10_000),
      bFinishedAtMs: intBetween(-500, 10_000),
      bMtimeMs: intBetween(-500, 10_000),
      cFinishedAtMs: intBetween(-500, 10_000),
      cMtimeMs: intBetween(-500, 10_000),
      aDirRank: intBetween(0, 2),
      bDirRank: intBetween(0, 2),
      cDirRank: intBetween(0, 2),
      aLex: intBetween(0, 100),
      bLex: intBetween(0, 100),
      cLex: intBetween(0, 100),
    },
    ({
      aFinishedAtMs,
      aMtimeMs,
      bFinishedAtMs,
      bMtimeMs,
      cFinishedAtMs,
      cMtimeMs,
      aDirRank,
      bDirRank,
      cDirRank,
      aLex,
      bLex,
      cLex,
    }) => {
      const aTs = resolveWorkerRunSortTimestampMs(aFinishedAtMs, aMtimeMs);
      const bTs = resolveWorkerRunSortTimestampMs(bFinishedAtMs, bMtimeMs);

      expect(aTs).toBeGreaterThanOrEqual(0);
      if (aFinishedAtMs > 0) {
        expect(aTs).toBe(aFinishedAtMs);
      } else if (aMtimeMs > 0) {
        expect(aTs).toBe(aMtimeMs);
      } else {
        expect(aTs).toBe(0);
      }

      const tieAB = aLex - bLex;
      const tieBA = bLex - aLex;
      const tieBC = bLex - cLex;
      const tieAC = aLex - cLex;

      const cmpAB = compareWorkerRunRecency(
        aFinishedAtMs,
        aMtimeMs,
        bFinishedAtMs,
        bMtimeMs,
        aDirRank,
        bDirRank,
        tieAB
      );
      const cmpBA = compareWorkerRunRecency(
        bFinishedAtMs,
        bMtimeMs,
        aFinishedAtMs,
        aMtimeMs,
        bDirRank,
        aDirRank,
        tieBA
      );
      const cmpBC = compareWorkerRunRecency(
        bFinishedAtMs,
        bMtimeMs,
        cFinishedAtMs,
        cMtimeMs,
        bDirRank,
        cDirRank,
        tieBC
      );
      const cmpAC = compareWorkerRunRecency(
        aFinishedAtMs,
        aMtimeMs,
        cFinishedAtMs,
        cMtimeMs,
        aDirRank,
        cDirRank,
        tieAC
      );

      // Range, reflexivity, antisymmetry
      expect([-1, 0, 1]).toContain(cmpAB);
      expect(
        compareWorkerRunRecency(
          aFinishedAtMs,
          aMtimeMs,
          aFinishedAtMs,
          aMtimeMs,
          aDirRank,
          aDirRank,
          0
        )
      ).toBe(0);
      expect(cmpAB + cmpBA).toBe(0);

      // Newest-first strict dominance regardless of dirRank or lex tie-breaker
      if (aTs > bTs) {
        expect(cmpAB).toBe(-1);
        expect(cmpBA).toBe(1);
      } else if (aTs < bTs) {
        expect(cmpAB).toBe(1);
        expect(cmpBA).toBe(-1);
      } else if (aDirRank < bDirRank) {
        expect(cmpAB).toBe(-1);
      } else if (aDirRank > bDirRank) {
        expect(cmpAB).toBe(1);
      }

      // Transitivity of total weak order
      if (cmpAB <= 0 && cmpBC <= 0) {
        expect(cmpAC).toBeLessThanOrEqual(0);
      }
      if (cmpAB >= 0 && cmpBC >= 0) {
        expect(cmpAC).toBeGreaterThanOrEqual(0);
      }

      // parseWorkerRunFinishedAtMs handles positive numbers, ISO strings, and invalid inputs
      if (aFinishedAtMs > 0) {
        const ms = 1_700_000_000_000 + aFinishedAtMs;
        expect(parseWorkerRunFinishedAtMs(ms)).toBe(ms);
        expect(parseWorkerRunFinishedAtMs(new Date(ms).toISOString())).toBe(ms);
      } else {
        expect(parseWorkerRunFinishedAtMs(aFinishedAtMs)).toBe(0);
      }
      expect(parseWorkerRunFinishedAtMs("not-a-timestamp")).toBe(0);
      expect(parseWorkerRunFinishedAtMs("   ")).toBe(0);
      expect(parseWorkerRunFinishedAtMs(Number.NaN)).toBe(0);
      expect(parseWorkerRunFinishedAtMs(Number.POSITIVE_INFINITY)).toBe(0);
      expect(parseWorkerRunFinishedAtMs(undefined)).toBe(0);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "readWorkerRunReports sorts by newest mtimeMs so recent a-q runs are never crowded out by >25 older r-z runs",
    {
      oldCount: intBetween(26, 34),
      recentCount: intBetween(3, 7),
      lowPrefix: lowPrefixArb,
      highPrefix: highPrefixArb,
    },
    ({ oldCount, recentCount, lowPrefix, highPrefix }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-worker-runs-mtime-"));
      const storePath = join(root, "shared-store/lion.sqlite");
      const sharedDir = resolveSharedWorkerRunsDir(root, storePath);
      mkdirSync(sharedDir, { recursive: true });
      try {
        // Noise files that must never crash or appear in workerRuns
        writeFileSync(
          join(sharedDir, "fleet-state.json"),
          JSON.stringify({ wave: 1 }),
          "utf8"
        );
        writeFileSync(join(sharedDir, "zzz-corrupt.json"), "{not-json", "utf8");

        const baseEpochSec = 1_700_000_000;
        // Write >25 older r-z reports without finishedAt
        for (let i = 0; i < oldCount; i += 1) {
          const idx = String(i).padStart(2, "0");
          const taskId = `${highPrefix}-old-${idx}`;
          const filePath = join(sharedDir, `${taskId}-e1.json`);
          writeFileSync(
            filePath,
            JSON.stringify({
              agentId: "worker-1",
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              finalText: `old-${idx}`,
              ok: true,
              taskId,
              turns: 2,
            }),
            "utf8"
          );
          const tsSec = baseEpochSec + i * 10;
          utimesSync(filePath, tsSec, tsSec);
        }

        // Write newer a-q reports with strictly higher mtimeMs
        const expectedRecentIds: string[] = [];
        for (let j = 0; j < recentCount; j += 1) {
          const idx = String(j).padStart(2, "0");
          const taskId = `${lowPrefix}-recent-${idx}`;
          const filePath = join(sharedDir, `${taskId}-e1.json`);
          writeFileSync(
            filePath,
            JSON.stringify({
              agentId: "worker-2",
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              finalText: `recent-${idx}`,
              ok: true,
              taskId,
              turns: 3,
            }),
            "utf8"
          );
          const tsSec = baseEpochSec + 10_000 + j * 60;
          utimesSync(filePath, tsSec, tsSec);
          expectedRecentIds.unshift(`${taskId}-e1`);
        }

        const reports = readWorkerRunReports(root, storePath);
        expect(reports.length).toBe(oldCount + recentCount);
        expect(reports.some((r) => r.id.includes("fleet-state"))).toBe(false);

        // Every recent a-q run must appear at the very front in newest-first order
        expect(reports.slice(0, recentCount).map((r) => r.id)).toEqual(
          expectedRecentIds
        );

        // Entire returned window must be non-increasing by mtimeMs
        for (let k = 1; k < reports.length; k += 1) {
          expect(reports[k - 1]?.mtimeMs ?? 0).toBeGreaterThanOrEqual(
            reports[k]?.mtimeMs ?? 0
          );
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "explicit finishedAt overrides inverted mtimeMs, supports ISO and numeric ms, and deduplicates shared vs legacy dirs keeping newest",
    {
      lowPrefix: lowPrefixArb,
      highPrefix: highPrefixArb,
      offsetMin: intBetween(1, 30),
      useNumericFinishedAt: Arbitrary.schema(Schema.Boolean),
    },
    ({ lowPrefix, highPrefix, offsetMin, useNumericFinishedAt }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-worker-runs-finished-"));
      const storePath = join(root, "shared-store/lion.sqlite");
      const sharedDir = resolveSharedWorkerRunsDir(root, storePath);
      const legacyDir = join(root, ".cache/worker-runs");
      mkdirSync(sharedDir, { recursive: true });
      mkdirSync(legacyDir, { recursive: true });
      try {
        const baseMs = 1_750_000_000_000;

        // 26 older r-z runs with ARTIFICIALLY NEWER mtimeMs but older finishedAt
        for (let i = 0; i < 26; i += 1) {
          const idx = String(i).padStart(2, "0");
          const taskId = `${highPrefix}-older-${idx}`;
          const filePath = join(sharedDir, `${taskId}-e1.json`);
          const finishedMs = baseMs + i * 1000;
          writeFileSync(
            filePath,
            JSON.stringify({
              agentId: "worker-old",
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              finalText: `older-${idx}`,
              finishedAt: new Date(finishedMs).toISOString(),
              ok: true,
              taskId,
              turns: 1,
            }),
            "utf8"
          );
          const fakeNewMtimeSec = (baseMs + 999_999_000) / 1000;
          utimesSync(filePath, fakeNewMtimeSec, fakeNewMtimeSec);
        }

        // Newest a-q run with OLDER mtimeMs but NEWER explicit finishedAt
        const newestTaskId = `${lowPrefix}-explicit-newest`;
        const newestMs = baseMs + 500_000 + offsetMin * 60_000;
        const newestPath = join(sharedDir, `${newestTaskId}-e1.json`);
        writeFileSync(
          newestPath,
          JSON.stringify({
            agentId: "worker-new",
            branch: `worker/${newestTaskId}-e1`,
            epoch: 1,
            finalText: "explicit-newest",
            finishedAt: useNumericFinishedAt
              ? newestMs
              : new Date(newestMs).toISOString(),
            ok: true,
            taskId: newestTaskId,
            turns: 4,
          }),
          "utf8"
        );
        const oldMtimeSec = (baseMs - 500_000) / 1000;
        utimesSync(newestPath, oldMtimeSec, oldMtimeSec);

        // Duplicate taskId across sharedDir and legacyDir: newer copy wins, no duplicate id
        const dupTaskId = `${lowPrefix}-dup-task`;
        const dupOlderMs = baseMs + 200_000;
        const dupNewerMs = baseMs + 400_000;
        writeFileSync(
          join(sharedDir, `${dupTaskId}-e1.json`),
          JSON.stringify({
            agentId: "worker-shared-old",
            branch: `worker/${dupTaskId}-e1`,
            epoch: 1,
            finalText: "shared-older",
            finishedAt: new Date(dupOlderMs).toISOString(),
            ok: false,
            taskId: dupTaskId,
            turns: 1,
          }),
          "utf8"
        );
        writeFileSync(
          join(legacyDir, `${dupTaskId}-e1.json`),
          JSON.stringify({
            agentId: "worker-legacy-new",
            branch: `worker/${dupTaskId}-e1`,
            epoch: 1,
            finalText: "legacy-newer",
            finishedAt: new Date(dupNewerMs).toISOString(),
            ok: true,
            taskId: dupTaskId,
            turns: 5,
          }),
          "utf8"
        );

        // Equal-timestamp tie duplicate across sharedDir vs legacyDir: sharedDir wins
        const tieTaskId = `${lowPrefix}-tie-task`;
        const tieIso = new Date(baseMs + 300_000).toISOString();
        writeFileSync(
          join(sharedDir, `${tieTaskId}-e1.json`),
          JSON.stringify({
            agentId: "worker-shared-tie",
            branch: `worker/${tieTaskId}-e1`,
            epoch: 1,
            finalText: "shared-tie-winner",
            finishedAt: tieIso,
            ok: true,
            taskId: tieTaskId,
            turns: 2,
          }),
          "utf8"
        );
        writeFileSync(
          join(legacyDir, `${tieTaskId}-e1.json`),
          JSON.stringify({
            agentId: "worker-legacy-tie",
            branch: `worker/${tieTaskId}-e1`,
            epoch: 1,
            finalText: "legacy-tie-loser",
            finishedAt: tieIso,
            ok: false,
            taskId: tieTaskId,
            turns: 9,
          }),
          "utf8"
        );

        const reports = readWorkerRunReports(root, storePath);
        expect(reports.length).toBe(29);
        expect(new Set(reports.map((r) => r.id)).size).toBe(reports.length);

        expect(reports[0]?.id).toBe(`${newestTaskId}-e1`);
        expect(reports[0]?.finishedAt).toBe(new Date(newestMs).toISOString());

        expect(reports[1]?.id).toBe(`${dupTaskId}-e1`);
        expect(reports[1]?.finalText).toBe("legacy-newer");

        expect(reports[2]?.id).toBe(`${tieTaskId}-e1`);
        expect(reports[2]?.finalText).toBe("shared-tie-winner");
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "runWorkerPool persists valid ISO finishedAt timestamps in worker run report JSON for both succeeded and failed tasks",
    {
      seed: segArb,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-worker-finished-at-"));
        const repoRoot = join(tmp, "repo");
        const storePath = join(tmp, "shared.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repoRoot]);
          git(repoRoot, ["config", "user.email", "worker@lion.dev"]);
          git(repoRoot, ["config", "user.name", "Lion Worker"]);
          writeFileSync(join(repoRoot, "README.md"), "base\n", "utf8");
          git(repoRoot, ["add", "README.md"]);
          git(repoRoot, ["commit", "-m", "init"]);

          const okTaskId = `alpha-ok-${seed}`;
          const failTaskId = `beta-fail-${seed}`;
          const setup = await openSharedQueueSession(repoRoot, storePath);
          try {
            await enqueueWorkTask(setup.session, {
              createdAtMs: 1000,
              id: okTaskId,
              magnitude: "S",
              title: `Success report task [scope:write:${okTaskId}.txt]`,
            });
            await enqueueWorkTask(setup.session, {
              createdAtMs: 1001,
              id: failTaskId,
              magnitude: "S",
              title: `Failure report task [scope:write:${failTaskId}.txt]`,
            });
          } finally {
            setup.close();
          }

          const beforeMs = Date.now();
          const report = await runWorkerPool({
            clockNowMs: 5000,
            concurrency: 2,
            drainMergeQueue: false,
            executeTask: ({ taskId, worktreeDir }) => {
              if (taskId === okTaskId) {
                writeFileSync(
                  join(worktreeDir, `${taskId}.txt`),
                  `done:${taskId}\n`,
                  "utf8"
                );
                return Promise.resolve({
                  finalText: "completed ok",
                  ok: true,
                  turns: 1,
                });
              }
              return Promise.resolve({
                error: "simulated-failure",
                finalText: "failed run",
                ok: false,
                turns: 1,
              });
            },
            once: true,
            repoRoot,
            storePath,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `ts-${seed}`,
          });
          const afterMs = Date.now();

          expect(report.completed).toBe(1);
          expect(report.failed).toBe(1);

          const persistedByTask = new Map<string, string>();
          for (const taskId of [okTaskId, failTaskId]) {
            const outcome = report.outcomes.find((o) => o.taskId === taskId);
            expect(outcome?.reportPath).toBeDefined();
            const reportPath = outcome?.reportPath as string;
            expect(existsSync(reportPath)).toBe(true);
            const raw = JSON.parse(readFileSync(reportPath, "utf8")) as Record<
              string,
              unknown
            >;
            expect(typeof raw.finishedAt).toBe("string");
            const finishedAt = raw.finishedAt as string;
            expect(finishedAt).toMatch(ISO_TIMESTAMP_RE);
            const parsedMs = parseWorkerRunFinishedAtMs(finishedAt);
            expect(parsedMs).toBe(Date.parse(finishedAt));
            expect(parsedMs).toBeGreaterThanOrEqual(beforeMs);
            expect(parsedMs).toBeLessThanOrEqual(afterMs);
            persistedByTask.set(taskId, finishedAt);

            // Backdate filesystem mtime to confirm ops-snapshot still reads persisted finishedAt
            const staleSec = 1_600_000_000;
            utimesSync(reportPath, staleSec, staleSec);
          }

          const readReports = readWorkerRunReports(repoRoot, storePath);
          for (const taskId of [okTaskId, failTaskId]) {
            const found = readReports.find((r) => r.taskId === taskId);
            expect(found?.finishedAt).toBe(persistedByTask.get(taskId));
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
