import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  type CachedProbeEntry,
  distFreshnessDigest,
  historyFingerprint,
  readProbeCache,
  readQueryCache,
  readReportCache,
  sharedHistoryCacheDir,
  writeProbeCache,
  writeQueryCache,
  writeReportCache,
} from "../cache.ts";
import { ownEnvironment } from "../git.ts";
import { DOCS as RECORD_DOCS } from "../record.ts";
import {
  collectReferencedSourceIds,
  commitText,
  sourceId,
  writeCommitSources,
} from "../research.ts";

const DIST_BODY_RE = /^[a-z0-9_]{3,24}$/;
const MUTATED_BYTE_RE = /^[a-z0-9_]{1,8}$/;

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

  it.prop(
    "distFreshnessDigest is content-addressed (mtime-independent) so sibling detached worktrees share report.json cache hits while invalidating on dist byte changes",
    {
      distBody: Schema.String.check(Schema.isPattern(DIST_BODY_RE)),
      mtimeOffsetSec: Schema.Int.check(
        Schema.isBetween({ maximum: 100_000, minimum: 10 })
      ),
      mutatedByte: Schema.String.check(Schema.isPattern(MUTATED_BYTE_RE)),
    },
    ({ distBody, mtimeOffsetSec, mutatedByte }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-hist-dist-wt-"));
      const mainRepo = join(root, "main");
      const wtRepo = join(root, "wt");
      try {
        runGit(root, ["init", "-b", "main", mainRepo]);
        mkdirSync(join(mainRepo, "packages", "core", "src"), {
          recursive: true,
        });
        writeFileSync(
          join(mainRepo, "packages", "core", "package.json"),
          JSON.stringify({
            name: "@lionlang/core",
            scripts: { build: "tsdown" },
          })
        );
        writeFileSync(
          join(mainRepo, "packages", "core", "src", "index.ts"),
          "export const v = 1;\n"
        );
        writeFileSync(join(mainRepo, ".gitignore"), "packages/*/dist/\n");
        runGit(mainRepo, ["add", "."]);
        runGit(mainRepo, ["commit", "-m", "init"]);
        runGit(mainRepo, ["worktree", "add", "--detach", wtRepo, "HEAD"]);

        const tMain = new Date(1_700_000_000_000);
        const tWt = new Date(1_700_000_000_000 + mtimeOffsetSec * 1000);
        const mainDistFile = join(
          mainRepo,
          "packages",
          "core",
          "dist",
          "index.mjs"
        );
        const wtDistFile = join(
          wtRepo,
          "packages",
          "core",
          "dist",
          "index.mjs"
        );
        mkdirSync(join(mainRepo, "packages", "core", "dist"), {
          recursive: true,
        });
        mkdirSync(join(wtRepo, "packages", "core", "dist"), {
          recursive: true,
        });
        writeFileSync(mainDistFile, `export const body = "${distBody}";\n`);
        writeFileSync(wtDistFile, `export const body = "${distBody}";\n`);
        utimesSync(mainDistFile, tMain, tMain);
        utimesSync(wtDistFile, tWt, tWt);

        // Identical dist/ bytes built at distinct mtimes produce identical digests and history fingerprints.
        expect(distFreshnessDigest(mainRepo)).toBe(distFreshnessDigest(wtRepo));
        const fixedNow = new Date("2026-12-08T12:00:00Z");
        const mainFp = historyFingerprint(mainRepo, undefined, fixedNow);
        const wtFp = historyFingerprint(wtRepo, undefined, fixedNow);
        expect(mainFp).toBeDefined();
        expect(wtFp).toBe(mainFp);

        // Report cache entry written by mainRepo is immediately a direct hit in detached wtRepo.
        writeReportCache(mainRepo, {
          checkText: "✓ cached",
          fingerprint: mainFp as string,
          ok: true,
          pages: { "CHANGELOG.md": "ok\n" },
          writeText: "✓ wrote",
        });
        expect(readReportCache(wtRepo, undefined, wtFp)?.checkText).toBe(
          "✓ cached"
        );

        // Mutating even one byte inside dist/ immediately invalidates both digest and fingerprint.
        writeFileSync(
          wtDistFile,
          `export const body = "${distBody}_${mutatedByte}";\n`
        );
        utimesSync(wtDistFile, tMain, tMain);
        expect(distFreshnessDigest(wtRepo)).not.toBe(
          distFreshnessDigest(mainRepo)
        );
        expect(historyFingerprint(wtRepo, undefined, fixedNow)).not.toBe(
          mainFp
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "writeCommitSources materializes only referenced commits, populates shared commits-v1 cache across detached worktrees, and honors skipNoteSourceFiles",
    {
      extraCommits: Schema.Int.check(
        Schema.isBetween({ maximum: 4, minimum: 1 })
      ),
      skipNoteSourceFiles: Schema.Boolean,
    },
    ({ extraCommits, skipNoteSourceFiles }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-hist-commits-wt-"));
      const mainRepo = join(root, "main");
      const wtRepo = join(root, "wt");
      try {
        runGit(root, ["init", "-b", "main", mainRepo]);
        mkdirSync(join(mainRepo, "history", "notes"), { recursive: true });
        mkdirSync(join(mainRepo, "history", "research", "notes"), {
          recursive: true,
        });
        writeFileSync(join(mainRepo, "history", "core.json"), '["begin"]\n');
        for (const doc of RECORD_DOCS) {
          const docPath = join(mainRepo, doc.path);
          mkdirSync(dirname(docPath), { recursive: true });
          writeFileSync(docPath, `# ${doc.id}\n`);
        }
        writeFileSync(
          join(mainRepo, ".gitignore"),
          "history/research/sources/\nhistory/research/steps/*.json\n"
        );
        runGit(mainRepo, ["add", "."]);
        runGit(mainRepo, ["commit", "-m", "initial referenced commit"]);
        const citedHash = execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: mainRepo,
          encoding: "utf8",
          env: ownEnvironment(),
        }).trim();
        const citedId = sourceId(citedHash);

        const unreferencedHashes: string[] = [];
        for (let i = 0; i < extraCommits; i += 1) {
          writeFileSync(join(mainRepo, `f${i}.txt`), `payload-${i}\n`);
          runGit(mainRepo, ["add", "."]);
          runGit(mainRepo, ["commit", "-m", `unreferenced commit ${i}`]);
          unreferencedHashes.push(
            execFileSync("git", ["rev-parse", "HEAD"], {
              cwd: mainRepo,
              encoding: "utf8",
              env: ownEnvironment(),
            }).trim()
          );
        }

        // Add one note citing the initial commit and one self-sourced claim.
        writeFileSync(
          join(mainRepo, "history", "notes", "note-a.json"),
          JSON.stringify({
            claims: [
              {
                id: "cited-1",
                quote: "initial referenced commit",
                says: { area: "record", behavior: "b", is: "ok" },
                source: citedId,
              },
              {
                id: "self-1",
                quote: "self note",
                says: { area: "record", behavior: "s", is: "ok" },
              },
            ],
            title: "self note",
          })
        );
        // 20-runs.json must be excluded by collectReferencedSourceIds.
        writeFileSync(
          join(mainRepo, "history", "research", "notes", "20-runs.json"),
          JSON.stringify({
            claims: [{ id: "r1", quote: "q", says: {}, source: "run-ignored" }],
          })
        );
        runGit(mainRepo, ["add", "history/notes/note-a.json"]);
        runGit(mainRepo, ["commit", "-m", "add history note"]);
        runGit(mainRepo, ["worktree", "add", "--detach", wtRepo, "HEAD"]);

        const refSet = collectReferencedSourceIds(
          [
            {
              data: JSON.parse(
                readFileSync(
                  join(mainRepo, "history", "notes", "note-a.json"),
                  "utf8"
                )
              ),
              path: "history/notes/note-a.json",
            },
          ],
          join(mainRepo, "history", "research", "notes")
        );
        expect(refSet.has(citedId)).toBe(true);
        expect(refSet.has("notes/self-1")).toBe(true);
        expect(refSet.has("run-ignored")).toBe(false);

        const totalCommits = writeCommitSources(
          mainRepo,
          undefined,
          undefined,
          { skipNoteSourceFiles }
        );
        expect(totalCommits).toBe(extraCommits + 2);

        const mainSourcesDir = join(mainRepo, "history", "research", "sources");
        expect(existsSync(join(mainSourcesDir, `${citedId}.txt`))).toBe(true);
        const expectedCommitText = commitText(mainRepo, citedHash);
        expect(
          readFileSync(join(mainSourcesDir, `${citedId}.txt`), "utf8")
        ).toBe(expectedCommitText);
        // Unreferenced commits must never be materialized.
        for (const h of unreferencedHashes) {
          expect(existsSync(join(mainSourcesDir, `${sourceId(h)}.txt`))).toBe(
            false
          );
        }
        expect(existsSync(join(mainSourcesDir, "notes", "self-1.txt"))).toBe(
          !skipNoteSourceFiles
        );

        // Shared cross-worktree commits-v1 cache holds ONLY the referenced commit.
        const sharedDir = sharedHistoryCacheDir(mainRepo);
        expect(sharedDir).toBeDefined();
        const cachedCommits = readdirSync(
          join(sharedDir as string, "commits-v1")
        );
        expect(cachedCommits).toEqual([`${citedHash}.txt`]);

        // Sibling detached worktree reuses commits-v1 and writes byte-identical source text.
        writeCommitSources(wtRepo, undefined, undefined, {
          skipNoteSourceFiles: true,
        });
        const wtCitedPath = join(
          wtRepo,
          "history",
          "research",
          "sources",
          `${citedId}.txt`
        );
        expect(existsSync(wtCitedPath)).toBe(true);
        expect(readFileSync(wtCitedPath, "utf8")).toBe(expectedCommitText);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );
});
