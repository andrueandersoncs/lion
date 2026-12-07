import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  type CachedProbeEntry,
  readProbeCache,
  readQueryCache,
  readReportCache,
  sharedHistoryCacheDir,
  writeProbeCache,
  writeQueryCache,
  writeReportCache,
} from "../cache.ts";
import { ownEnvironment } from "../git.ts";

const runGit = (cwd: string, args: readonly string[]): void => {
  execFileSync("git", [...args], {
    cwd,
    env: {
      ...ownEnvironment(),
      GIT_AUTHOR_EMAIL: "test@lion.local",
      GIT_AUTHOR_NAME: "Lion Test",
      GIT_COMMITTER_EMAIL: "test@lion.local",
      GIT_COMMITTER_NAME: "Lion Test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

const safeId = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,12}$/))
);

const cacheEntryArb = Arbitrary.schema(
  Schema.Struct({
    fingerprint: Schema.String.check(Schema.isPattern(/^[a-f0-9]{8,16}$/)),
    is: Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/)),
    line: Schema.String.check(Schema.isPattern(/^[a-z0-9 ]{3,20}$/)),
  })
);

describe("shared cross-worktree history cache", () => {
  it.prop(
    "isolates custom folders and shares union-merged probe/report/query caches across sibling git worktrees",
    {
      aKey: safeId,
      bKey: safeId,
      customFolder: safeId,
      entryA: cacheEntryArb,
      entryB: cacheEntryArb,
    },
    ({ aKey, bKey, customFolder, entryA, entryB }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-hist-wt-"));
      const mainRepo = join(root, "main");
      const wtRepo = join(root, "wt");
      try {
        runGit(root, ["init", "-b", "main", mainRepo]);
        writeFileSync(join(mainRepo, "README.md"), "init\n");
        runGit(mainRepo, ["add", "README.md"]);
        runGit(mainRepo, ["commit", "-m", "init"]);
        runGit(mainRepo, ["worktree", "add", "-b", "branch-wt", wtRepo]);

        // Custom folders never resolve to the shared cache dir
        expect(
          sharedHistoryCacheDir(mainRepo, `custom/${customFolder}`)
        ).toBeUndefined();
        // Non-git temp dir never resolves to a shared cache dir
        expect(sharedHistoryCacheDir(root)).toBeUndefined();
        // Both sibling worktrees resolve to the exact same shared cache dir
        const mainShared = sharedHistoryCacheDir(mainRepo);
        const wtShared = sharedHistoryCacheDir(wtRepo);
        expect(mainShared).toBeDefined();
        expect(wtShared).toBe(mainShared);

        const recA: CachedProbeEntry = { ...entryA, says: undefined };
        const recB: CachedProbeEntry = { ...entryB, says: undefined };

        // Write from mainRepo -> immediately visible in fresh sibling worktree wtRepo
        writeProbeCache(mainRepo, { [aKey]: recA });
        expect(readProbeCache(wtRepo)[aKey]).toEqual(recA);

        // Write distinct key from wtRepo -> union-merged in mainRepo without losing aKey
        if (aKey !== bKey) {
          writeProbeCache(wtRepo, { [bKey]: recB });
          const mergedInMain = readProbeCache(mainRepo);
          expect(mergedInMain[aKey]).toEqual(recA);
          expect(mergedInMain[bKey]).toEqual(recB);
        }

        // Report cache written in mainRepo is readable in fresh sibling worktree
        writeReportCache(mainRepo, {
          checkText: "ok",
          fingerprint: entryA.fingerprint,
          ok: true,
          pages: {
            "CHANGELOG.md": "c",
            "DECISIONS.md": "d",
            "docs/changelog.html": "h",
          },
          writeText: "wrote",
        });
        expect(readReportCache(wtRepo)?.fingerprint).toBe(entryA.fingerprint);
        // Writing a second distinct fingerprint in wtRepo preserves entryA in shared report.json
        if (entryA.fingerprint !== entryB.fingerprint) {
          writeReportCache(wtRepo, {
            checkText: "ok-b",
            fingerprint: entryB.fingerprint,
            ok: true,
            pages: {
              "CHANGELOG.md": "c",
              "DECISIONS.md": "d",
              "docs/changelog.html": "h",
            },
            writeText: "wrote-b",
          });
          expect(
            readReportCache(mainRepo, undefined, entryB.fingerprint)?.checkText
          ).toBe("ok-b");
          expect(
            readReportCache(wtRepo, undefined, entryA.fingerprint)?.checkText
          ).toBe("ok");
        }

        // Query cache written in mainRepo is readable in fresh sibling worktree
        writeQueryCache(mainRepo, {
          [aKey]: { fingerprint: entryA.fingerprint, value: entryA.is },
        });
        expect(readQueryCache(wtRepo)[aKey]?.value).toBe(entryA.is);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );
});
