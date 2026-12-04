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
import { checkBuiltDistFreshness } from "../../../history/src/dist-freshness.ts";
import {
  buildFilteredTurboArgs,
  buildFilteredTurboDirArgs,
  discoverDistBuiltPackageNames,
  discoverDistExportingPackages,
  findStaleBuiltPackages,
  findStaleDistBuiltPackageNames,
  scanDistTree,
  stampAllBuiltPackageDistHashes,
} from "../dist-freshness.ts";
import {
  computePackageSrcHash,
  isPackageDistContentFresh,
  stampPackageDistHash,
} from "../dist-hash.ts";
import { REPOSITORY } from "../sources.ts";

const bool = Arbitrary.schema(Schema.Boolean);
const pkgSlug = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(12),
    Schema.isPattern(/^[a-z][a-z0-9-]*$/)
  )
);

describe("built dist/ freshness detection and filtered Turbo rebuild planning", () => {
  it.prop(
    "discoverDistExportingPackages selects only packages with scripts.build, src/, and dist/ exports, excluding non-dist packages like site-runtime and repl",
    {
      hasBuildScript: bool,
      hasDistExport: bool,
      hasSrcDir: bool,
      slug: pkgSlug,
    },
    ({ hasBuildScript, hasDistExport, hasSrcDir, slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-dist-discover-"));
      try {
        const pkgDir = join(root, "packages", slug);
        mkdirSync(pkgDir, { recursive: true });
        if (hasSrcDir) {
          mkdirSync(join(pkgDir, "src"), { recursive: true });
        }
        writeFileSync(
          join(pkgDir, "package.json"),
          JSON.stringify({
            ...(hasDistExport ? { exports: { ".": "./dist/index.mjs" } } : {}),
            name: `@lionlang/${slug}`,
            scripts: hasBuildScript ? { build: "tsdown" } : {},
          })
        );
        const discovered = discoverDistExportingPackages(root);
        const shouldDiscover = hasBuildScript && hasSrcDir && hasDistExport;
        expect(discovered.map((p) => p.name)).toEqual(
          shouldDiscover ? [`@lionlang/${slug}`] : []
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 32 } }
  );

  it.prop(
    "findStaleBuiltPackages detects missing-dist, missing-entry, and src-newer while ignoring newer test files",
    {
      scenario: Arbitrary.schema(
        Schema.Literals([
          "fresh",
          "missing-dist",
          "missing-entry",
          "src-newer",
          "only-test-newer",
        ])
      ),
      slug: pkgSlug,
    },
    ({ scenario, slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-dist-stale-"));
      try {
        const pkgDir = join(root, "packages", slug);
        const srcDir = join(pkgDir, "src");
        const testsDir = join(srcDir, "tests");
        const distDir = join(pkgDir, "dist");
        mkdirSync(testsDir, { recursive: true });

        const pkgJsonPath = join(pkgDir, "package.json");
        const srcFile = join(srcDir, "index.ts");
        const testFile = join(testsDir, "index.test.ts");
        const distFile = join(distDir, "index.mjs");
        const otherDistFile = join(distDir, "other.mjs");

        writeFileSync(
          pkgJsonPath,
          JSON.stringify({
            exports: { ".": "./dist/index.mjs" },
            name: `@lionlang/${slug}`,
            scripts: { build: "tsdown" },
          })
        );
        writeFileSync(srcFile, "export const x = 1;\n");
        writeFileSync(testFile, "export const t = 1;\n");

        const tOld = new Date(1_700_000_000_000);
        const tMid = new Date(1_700_000_060_000);
        const tNew = new Date(1_700_000_120_000);
        utimesSync(pkgJsonPath, tOld, tOld);
        utimesSync(srcFile, tOld, tOld);
        utimesSync(testFile, tOld, tOld);

        if (scenario !== "missing-dist") {
          mkdirSync(distDir, { recursive: true });
          if (scenario === "missing-entry") {
            writeFileSync(otherDistFile, "export const y = 2;\n");
            utimesSync(otherDistFile, tMid, tMid);
          } else {
            writeFileSync(distFile, "export const x = 1;\n");
            utimesSync(distFile, tMid, tMid);
          }
        }
        if (scenario === "src-newer") {
          utimesSync(srcFile, tNew, tNew);
        } else if (scenario === "only-test-newer") {
          utimesSync(testFile, tNew, tNew);
        }

        const stale = findStaleBuiltPackages(root);
        if (scenario === "fresh" || scenario === "only-test-newer") {
          expect(stale).toEqual([]);
        } else {
          expect(stale).toEqual([
            {
              dir: `packages/${slug}`,
              name: `@lionlang/${slug}`,
              reason: scenario,
            },
          ]);
          expect(buildFilteredTurboArgs(stale)).toEqual([
            "run",
            "build",
            `--filter=@lionlang/${slug}`,
          ]);
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it("discovers live dist-exporting packages (@lionlang/core, @lionlang/cli, @lionlang/ui) without site-runtime or repl", () => {
    const names = discoverDistExportingPackages(REPOSITORY).map((p) => p.name);
    expect(names).toContain("@lionlang/core");
    expect(names).toContain("@lionlang/cli");
    expect(names).toContain("@lionlang/ui");
    expect(names).not.toContain("@lionlang/site-runtime");
    expect(names).not.toContain("@lionlang/repl");
    expect(discoverDistBuiltPackageNames(REPOSITORY)).toContain("core");
    expect(buildFilteredTurboDirArgs(["core", "cli"])).toEqual([
      "run",
      "build",
      "--filter=./packages/core",
      "--filter=./packages/cli",
    ]);
    const scan = scanDistTree(join(REPOSITORY, "packages/core/src"), {
      repoRoot: REPOSITORY,
      skipTests: true,
    });
    expect(scan.count).toBeGreaterThan(0);
    expect(scan.newestFile?.startsWith("packages/core/src/")).toBe(true);
    expect(Array.isArray(findStaleDistBuiltPackageNames(REPOSITORY))).toBe(
      true
    );
  });

  it.prop(
    "content-addressed dist/.lion-src-hash keeps Turbo-restored dist/ fresh across git-rebase mtime jumps and catches real byte edits even when dist/ mtimes are newer",
    {
      payload: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99_999, minimum: 1 }))
      ),
      slug: pkgSlug,
    },
    ({ payload, slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-dist-hash-"));
      try {
        const pkgDir = join(root, "packages", slug);
        mkdirSync(join(pkgDir, "src"), { recursive: true });
        mkdirSync(join(pkgDir, "dist"), { recursive: true });
        const pkgJson = join(pkgDir, "package.json");
        const srcFile = join(pkgDir, "src", "index.ts");
        const distFile = join(pkgDir, "dist", "index.mjs");
        writeFileSync(
          pkgJson,
          JSON.stringify({
            exports: { ".": "./dist/index.mjs" },
            name: `@lionlang/${slug}`,
            scripts: { build: "tsdown" },
          })
        );
        writeFileSync(srcFile, `export const v = ${payload};\n`);
        writeFileSync(distFile, `export const v = ${payload};\n`);

        const stamped = stampAllBuiltPackageDistHashes(root);
        expect(stamped).toEqual([slug]);
        expect(stampPackageDistHash(pkgDir)).toBe(
          computePackageSrcHash(pkgDir)
        );
        expect(isPackageDistContentFresh(pkgDir)).toBe(true);

        // Simulate git rebase + Turbo cache restore: src/ mtime is 10 minutes NEWER than dist/, bytes unchanged!
        const oldTime = new Date(1_700_000_000_000);
        const newTime = new Date(1_700_000_600_000);
        utimesSync(distFile, oldTime, oldTime);
        utimesSync(join(pkgDir, "dist", ".lion-src-hash"), oldTime, oldTime);
        utimesSync(srcFile, newTime, newTime);

        expect(findStaleBuiltPackages(root)).toEqual([]);
        expect(findStaleDistBuiltPackageNames(root)).toEqual([]);
        expect(checkBuiltDistFreshness(root).ok).toBe(true);

        // Mutate 1 byte of src/ while forging dist/ mtime NEWER than src/: must detect staleness!
        writeFileSync(srcFile, `export const v = ${payload + 1};\n`);
        utimesSync(srcFile, oldTime, oldTime);
        utimesSync(distFile, newTime, newTime);
        utimesSync(join(pkgDir, "dist", ".lion-src-hash"), newTime, newTime);

        expect(isPackageDistContentFresh(pkgDir)).toBe(false);
        expect(findStaleBuiltPackages(root)).toEqual([
          {
            dir: `packages/${slug}`,
            name: `@lionlang/${slug}`,
            reason: "src-newer",
          },
        ]);
        expect(findStaleDistBuiltPackageNames(root)).toEqual([slug]);
        expect(checkBuiltDistFreshness(root).ok).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );
});
