/**
 * Property-based tests for newest-first Research Run Report sorting by
 * `completedAt` / `finishedAt` / `mtimeMs` (replacing lexicographic filename
 * ordering in `readResearchRunReports`).
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { readResearchRunReports } from "../ops-snapshot-readers.ts";
import { resolveSharedResearchRunsDir } from "../research-self-review.ts";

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
  "ops",
  "proof",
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

describe("ops-snapshot-readers Research Run Reports newest-first sorting", () => {
  it.prop(
    "readResearchRunReports sorts by newest mtimeMs when completedAt is absent or invalid regardless of lexicographic filename",
    {
      oldCount: intBetween(10, 18),
      recentCount: intBetween(3, 7),
      lowPrefix: lowPrefixArb,
      highPrefix: highPrefixArb,
    },
    ({ oldCount, recentCount, lowPrefix, highPrefix }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-research-runs-mtime-"));
      const storePath = join(root, "shared-store/lion.sqlite");
      const sharedDir = resolveSharedResearchRunsDir(root, storePath);
      mkdirSync(sharedDir, { recursive: true });
      try {
        // Noise files that must never crash or appear in researchRuns
        writeFileSync(join(sharedDir, "zzz-corrupt.json"), "{not-json", "utf8");
        writeFileSync(join(sharedDir, "zzz-notes.txt"), "ignored", "utf8");

        const baseEpochSec = 1_700_000_000;
        // Older high-lexicographic reports without valid completedAt
        for (let i = 0; i < oldCount; i += 1) {
          const idx = String(i).padStart(2, "0");
          const id = `${highPrefix}-old-${idx}`;
          const filePath = join(sharedDir, `${id}.json`);
          writeFileSync(
            filePath,
            JSON.stringify({
              branchName: `research/${id}`,
              completedAt: i % 2 === 0 ? "" : "not-a-timestamp",
              domain: "pl_compilers",
              id,
              ok: true,
              slug: id,
              title: `Old ${idx}`,
              turns: 2,
            }),
            "utf8"
          );
          const tsSec = baseEpochSec + i * 10;
          utimesSync(filePath, tsSec, tsSec);
        }

        // Newer low-lexicographic reports with strictly higher mtimeMs
        const expectedRecentIds: string[] = [];
        for (let j = 0; j < recentCount; j += 1) {
          const idx = String(j).padStart(2, "0");
          const id = `${lowPrefix}-recent-${idx}`;
          const filePath = join(sharedDir, `${id}.json`);
          writeFileSync(
            filePath,
            JSON.stringify({
              branchName: `research/${id}`,
              domain: "pl_compilers",
              id,
              ok: true,
              slug: id,
              title: `Recent ${idx}`,
              turns: 3,
            }),
            "utf8"
          );
          const tsSec = baseEpochSec + 10_000 + j * 60;
          utimesSync(filePath, tsSec, tsSec);
          expectedRecentIds.unshift(id);
        }

        const reports = readResearchRunReports(root, storePath);
        expect(reports.length).toBe(oldCount + recentCount);

        // Recent low-prefix runs appear first in strict newest-first order
        expect(reports.slice(0, recentCount).map((r) => r.id)).toEqual(
          expectedRecentIds
        );

        // Entire returned list is non-increasing by mtimeMs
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
    "explicit completedAt/finishedAt overrides inverted mtimeMs, supports ISO and numeric ms, and deduplicates shared vs legacy dirs keeping newest",
    {
      lowPrefix: lowPrefixArb,
      highPrefix: highPrefixArb,
      offsetMin: intBetween(1, 30),
      useNumericCompletedAt: Arbitrary.schema(Schema.Boolean),
      useFinishedAtAlias: Arbitrary.schema(Schema.Boolean),
    },
    ({
      lowPrefix,
      highPrefix,
      offsetMin,
      useNumericCompletedAt,
      useFinishedAtAlias,
    }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-research-runs-completed-"));
      const storePath = join(root, "shared-store/lion.sqlite");
      const sharedDir = resolveSharedResearchRunsDir(root, storePath);
      const legacyDir = join(root, ".cache/research-runs");
      mkdirSync(sharedDir, { recursive: true });
      mkdirSync(legacyDir, { recursive: true });
      try {
        const baseMs = 1_750_000_000_000;

        // 12 older high-lexicographic runs with ARTIFICIALLY NEWER mtimeMs but older completedAt
        for (let i = 0; i < 12; i += 1) {
          const idx = String(i).padStart(2, "0");
          const id = `${highPrefix}-older-${idx}`;
          const filePath = join(sharedDir, `${id}.json`);
          const completedMs = baseMs + i * 1000;
          writeFileSync(
            filePath,
            JSON.stringify({
              branchName: `research/${id}`,
              completedAt: new Date(completedMs).toISOString(),
              domain: "pl_compilers",
              id,
              ok: true,
              slug: id,
              title: `Older ${idx}`,
              turns: 1,
            }),
            "utf8"
          );
          const fakeNewMtimeSec = (baseMs + 999_999_000) / 1000;
          utimesSync(filePath, fakeNewMtimeSec, fakeNewMtimeSec);
        }

        // Newest low-lexicographic run with OLDER mtimeMs but NEWER explicit completedAt/finishedAt
        const newestId = `${lowPrefix}-explicit-newest`;
        const newestMs = baseMs + 500_000 + offsetMin * 60_000;
        const newestPath = join(sharedDir, `${newestId}.json`);
        const newestRawTs = useNumericCompletedAt
          ? newestMs
          : new Date(newestMs).toISOString();
        writeFileSync(
          newestPath,
          JSON.stringify({
            branchName: `research/${newestId}`,
            ...(useFinishedAtAlias
              ? { finishedAt: newestRawTs }
              : { completedAt: newestRawTs }),
            domain: "pl_compilers",
            id: newestId,
            ok: true,
            slug: newestId,
            title: "Explicit Newest",
            turns: 4,
          }),
          "utf8"
        );
        const oldMtimeSec = (baseMs - 500_000) / 1000;
        utimesSync(newestPath, oldMtimeSec, oldMtimeSec);

        // Duplicate id across sharedDir (older) and legacyDir (newer): newer legacy copy wins
        const dupId = `${lowPrefix}-dup-run`;
        const dupOlderMs = baseMs + 200_000;
        const dupNewerMs = baseMs + 400_000;
        writeFileSync(
          join(sharedDir, `${dupId}.json`),
          JSON.stringify({
            branchName: `research/${dupId}`,
            completedAt: new Date(dupOlderMs).toISOString(),
            domain: "pl_compilers",
            id: dupId,
            ok: false,
            slug: dupId,
            title: "shared-older",
            turns: 1,
          }),
          "utf8"
        );
        writeFileSync(
          join(legacyDir, `${dupId}.json`),
          JSON.stringify({
            branchName: `research/${dupId}`,
            completedAt: new Date(dupNewerMs).toISOString(),
            domain: "pl_compilers",
            id: dupId,
            ok: true,
            slug: dupId,
            title: "legacy-newer",
            turns: 5,
          }),
          "utf8"
        );

        // Equal-timestamp tie duplicate across sharedDir vs legacyDir: sharedDir wins
        const tieId = `${lowPrefix}-tie-run`;
        const tieIso = new Date(baseMs + 300_000).toISOString();
        writeFileSync(
          join(sharedDir, `${tieId}.json`),
          JSON.stringify({
            branchName: `research/${tieId}`,
            completedAt: tieIso,
            domain: "pl_compilers",
            id: tieId,
            ok: true,
            slug: tieId,
            title: "shared-tie-winner",
            turns: 2,
          }),
          "utf8"
        );
        writeFileSync(
          join(legacyDir, `${tieId}.json`),
          JSON.stringify({
            branchName: `research/${tieId}`,
            completedAt: tieIso,
            domain: "pl_compilers",
            id: tieId,
            ok: false,
            slug: tieId,
            title: "legacy-tie-loser",
            turns: 9,
          }),
          "utf8"
        );

        // Equal-timestamp same-dir tie: descending filename tie-break
        const sameTieIso = new Date(baseMs + 100_000).toISOString();
        const sameTieLowId = `${lowPrefix}-same-tie`;
        const sameTieHighId = `${highPrefix}-same-tie`;
        writeFileSync(
          join(sharedDir, `${sameTieLowId}.json`),
          JSON.stringify({
            branchName: `research/${sameTieLowId}`,
            completedAt: sameTieIso,
            domain: "pl_compilers",
            id: sameTieLowId,
            ok: true,
            slug: sameTieLowId,
            title: "same-tie-low",
            turns: 1,
          }),
          "utf8"
        );
        writeFileSync(
          join(sharedDir, `${sameTieHighId}.json`),
          JSON.stringify({
            branchName: `research/${sameTieHighId}`,
            completedAt: sameTieIso,
            domain: "pl_compilers",
            id: sameTieHighId,
            ok: true,
            slug: sameTieHighId,
            title: "same-tie-high",
            turns: 1,
          }),
          "utf8"
        );

        const reports = readResearchRunReports(root, storePath);
        expect(reports.length).toBe(17);
        expect(new Set(reports.map((r) => r.id)).size).toBe(reports.length);

        expect(reports[0]?.id).toBe(newestId);
        expect(reports[0]?.completedAt).toBe(new Date(newestMs).toISOString());
        expect(reports[0]?.mtimeMs).toBeGreaterThan(0);

        expect(reports[1]?.id).toBe(dupId);
        expect(reports[1]?.title).toBe("legacy-newer");

        expect(reports[2]?.id).toBe(tieId);
        expect(reports[2]?.title).toBe("shared-tie-winner");

        // Same-timestamp same-dir tie orders higher lexicographic filename first
        expect(reports[3]?.id).toBe(sameTieHighId);
        expect(reports[4]?.id).toBe(sameTieLowId);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
