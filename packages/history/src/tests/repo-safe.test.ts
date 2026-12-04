/**
 * Property-based tests for symlink-safe repository path resolution and reading
 * in `@lionlang/history` (`packages/history/src/repo.ts`).
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import {
  readRepoFileSafe,
  repositoryFunctions,
  resolveRepoPathSafe,
} from "../repo.ts";

const OPTIONS = { arbitrary: { runs: 30 } };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const safeNameArb = Arbitrary.map(
  Arbitrary.array(int(0, 25), { maxLength: 10, minLength: 3 }),
  (codes) => codes.map((c) => String.fromCharCode(97 + c)).join("")
);

describe("@lionlang/history symlink-safe repo reads", () => {
  it.prop(
    "readText and readRepoFileSafe reject every symlink pointing outside the repository root",
    {
      linkName: safeNameArb,
      secretPayload: safeNameArb,
    },
    ({ linkName, secretPayload }) => {
      const base = mkdtempSync(join(tmpdir(), "lion-repo-safe-"));
      try {
        const repoDir = join(base, "repo");
        const outsideDir = join(base, "outside");
        mkdirSync(repoDir, { recursive: true });
        mkdirSync(outsideDir, { recursive: true });
        const secretPath = join(outsideDir, `${linkName}.txt`);
        writeFileSync(secretPath, `SECRET:${secretPayload}`, "utf8");
        const linkPath = join(repoDir, `${linkName}.txt`);
        symlinkSync(secretPath, linkPath);

        // repo/read blocks outside-repo symlink escape (returns Exit.Failure)
        const fns = repositoryFunctions(repoDir);
        const readExit = Effect.runSyncExit(
          fns["repo/read"](`${linkName}.txt`)
        );
        expect(Exit.isFailure(readExit)).toBe(true);

        // resolveRepoPathSafe with rejectSymlinks rejects it cleanly
        const strictRes = resolveRepoPathSafe(repoDir, `${linkName}.txt`, {
          rejectSymlinks: true,
        });
        expect(strictRes.ok).toBe(false);
        if (!strictRes.ok) {
          expect(strictRes.reason).toContain("symbolic link");
        }
        const safeRead = readRepoFileSafe(repoDir, `${linkName}.txt`, {
          rejectSymlinks: true,
        });
        expect(safeRead.ok).toBe(false);

        // repo/files skips symlinks
        const filesRes = Effect.runSyncExit(fns["repo/files"]("."));
        expect(Exit.isSuccess(filesRes)).toBe(true);
        if (Exit.isSuccess(filesRes)) {
          expect(filesRes.value).toEqual([]);
        }
      } finally {
        rmSync(base, { force: true, recursive: true });
      }
    },
    OPTIONS
  );

  it.prop(
    "resolveRepoPathSafe enforces exact case, rejects self-reference prefixes, and reads valid regular files",
    {
      body: safeNameArb,
      fileStem: safeNameArb,
    },
    ({ body, fileStem }) => {
      const repoDir = mkdtempSync(join(tmpdir(), "lion-repo-case-"));
      try {
        mkdirSync(join(repoDir, "src"), { recursive: true });
        mkdirSync(join(repoDir, ".lion"), { recursive: true });
        const lowerRel = `src/${fileStem}.ts`;
        const upperRel = `src/${fileStem.toUpperCase()}.ts`;
        writeFileSync(join(repoDir, lowerRel), `export const v = "${body}";\n`);
        writeFileSync(join(repoDir, ".lion", "model.json"), '["begin"]\n');

        // Exact case succeeds
        const okRes = resolveRepoPathSafe(repoDir, lowerRel, {
          denyPrefixes: [".lion"],
          exactCase: true,
          rejectSymlinks: true,
        });
        expect(okRes.ok).toBe(true);
        const okRead = readRepoFileSafe(repoDir, lowerRel, {
          denyPrefixes: [".lion"],
          exactCase: true,
          rejectSymlinks: true,
        });
        expect(okRead.ok).toBe(true);
        if (okRead.ok) {
          expect(okRead.text).toContain(body);
        }

        // Mismatched case fails even on case-insensitive filesystems (APFS)
        const badCase = resolveRepoPathSafe(repoDir, upperRel, {
          exactCase: true,
          rejectSymlinks: true,
        });
        expect(badCase.ok).toBe(false);
        if (!badCase.ok) {
          expect(badCase.reason.toLowerCase()).toContain("case");
        }

        // Denied model prefix fails
        const selfRef = resolveRepoPathSafe(repoDir, ".lion/model.json", {
          denyPrefixes: [".lion"],
          exactCase: true,
          rejectSymlinks: true,
        });
        expect(selfRef.ok).toBe(false);
        if (!selfRef.ok) {
          expect(selfRef.reason).toContain(".lion");
        }

        // Traversal and backslashes fail
        const dotdot = resolveRepoPathSafe(repoDir, `../${fileStem}.ts`);
        expect(dotdot.ok).toBe(false);
        const backslash = resolveRepoPathSafe(repoDir, `src\\${fileStem}.ts`);
        expect(backslash.ok).toBe(false);
      } finally {
        rmSync(repoDir, { force: true, recursive: true });
      }
    },
    OPTIONS
  );

  it.prop(
    "readText permits valid intra-repo symlinks while strict resolveRepoPathSafe rejects them",
    {
      name: safeNameArb,
      payload: safeNameArb,
    },
    ({ name, payload }) => {
      const repoDir = mkdtempSync(join(tmpdir(), "lion-repo-intralink-"));
      try {
        mkdirSync(join(repoDir, "real"), { recursive: true });
        mkdirSync(join(repoDir, "alias"), { recursive: true });
        const target = join(repoDir, "real", `${name}.md`);
        writeFileSync(target, payload, "utf8");
        symlinkSync(`../real/${name}.md`, join(repoDir, "alias", `${name}.md`));

        // Intra-repo symlink stays readable by default repo/read
        const fns = repositoryFunctions(repoDir);
        const readRes = Effect.runSyncExit(
          fns["repo/read"](`alias/${name}.md`)
        );
        expect(Exit.isSuccess(readRes)).toBe(true);
        if (Exit.isSuccess(readRes)) {
          expect(readRes.value).toBe(payload);
        }

        // Strict mode rejects any symlink component
        const strict = resolveRepoPathSafe(repoDir, `alias/${name}.md`, {
          rejectSymlinks: true,
        });
        expect(strict.ok).toBe(false);
      } finally {
        rmSync(repoDir, { force: true, recursive: true });
      }
    },
    OPTIONS
  );
});
