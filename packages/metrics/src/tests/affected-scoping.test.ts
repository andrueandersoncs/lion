import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildLockReverseGraph,
  classifyMergeFiles,
  classifyScopedRootChange,
  isNonRuntimeRootFile,
  lockPackageSegments,
  matchesRepositoryScope,
  pick,
  READS_SCOPE_MAP,
  type ReachMap,
  reachableWorkspacesForLockKey,
} from "../affected.ts";
import {
  type CommandInvocation,
  reachedOf,
  touchesRepository,
} from "../reach.ts";
import { boolean, lion, someOf } from "./affected-test-helpers.ts";
import { element, word } from "./generators.ts";

describe("reach repository isolation and root classification", () => {
  it.prop(
    "classifies root Markdown and lint/editor configs as non-runtime root files while keeping bun.lock and package.json runtime-global",
    {
      config: element([
        "biome.jsonc",
        ".editorconfig",
        ".gitignore",
        ".prettierignore",
        "CHANGELOG.md",
        "README.md",
      ]),
      nested: element(["packages/a/biome.jsonc", "docs/README.md"]),
      runtimeRoot: element(["bun.lock", "package.json", "tsconfig.json"]),
    },
    ({ config, nested, runtimeRoot }) => {
      expect(isNonRuntimeRootFile(config)).toBe(true);
      expect(isNonRuntimeRootFile(runtimeRoot)).toBe(false);
      expect(isNonRuntimeRootFile(nested)).toBe(false);
    }
  );

  it.prop(
    "marks repository true only when a git invocation targets the repository or its git common dir, never for isolated temp-folder git calls",
    {
      commonSub: word,
      gitCommand: element(["git", "/usr/bin/git", "node", "bun"]),
      mode: element([
        "cwd-outside",
        "cwd-inside",
        "cwd-common",
        "flag-C-inside",
        "flag-C-outside",
        "flag-git-dir-inside",
        "flag-work-tree-common",
        "positional-inside",
        "env-inside",
        "env-common",
        "env-decoy",
        "shell-outside",
        "shell-redirect",
        "shell-inside",
        "legacy-no-invocations",
      ]),
      repoSub: word,
      tempName: word,
    },
    ({ commonSub, gitCommand, mode, repoSub, tempName }) => {
      const root = `/workspace/repo-${repoSub}`;
      const commonDir = `/shared-git/${commonSub}.git`;
      const tempDir = `/tmp/isolated-${tempName}`;
      const decoyDir = `/tmp/decoy-${tempName}/.git`;
      const isGit = gitCommand === "git" || gitCommand === "/usr/bin/git";

      if (mode === "legacy-no-invocations") {
        const traced = {
          commands: [gitCommand],
          read: [],
          scripts: [],
          test: `${root}/packages/a/src/tests/t.test.ts`,
        };
        const expected = gitCommand === "git";
        expect(touchesRepository(root, traced, commonDir)).toBe(expected);
        expect(
          reachedOf(root, "packages/a", traced, 1, () => false, commonDir)
            .repository
        ).toBe(expected);
        return;
      }

      const cases: Record<
        Exclude<typeof mode, "legacy-no-invocations">,
        {
          readonly expected: boolean;
          readonly invocation: CommandInvocation;
        }
      > = {
        "cwd-common": {
          expected: isGit,
          invocation: {
            args: ["rev-parse", "--git-dir"],
            command: gitCommand,
            cwd: commonDir,
          },
        },
        "cwd-inside": {
          expected: isGit,
          invocation: {
            args: ["rev-parse", "HEAD"],
            command: gitCommand,
            cwd: `${root}/packages/history`,
          },
        },
        "cwd-outside": {
          expected: false,
          invocation: {
            args: ["init", "-q"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "env-common": {
          expected: isGit,
          invocation: {
            args: ["status"],
            command: gitCommand,
            cwd: tempDir,
            gitEnv: { GIT_COMMON_DIR: commonDir },
          },
        },
        "env-decoy": {
          expected: false,
          invocation: {
            args: ["status"],
            command: gitCommand,
            cwd: tempDir,
            gitEnv: {
              GIT_DIR: decoyDir,
              GIT_INDEX_FILE: `${decoyDir}/index`,
            },
          },
        },
        "env-inside": {
          expected: isGit,
          invocation: {
            args: ["status"],
            command: gitCommand,
            cwd: tempDir,
            gitEnv: { GIT_DIR: `${root}/.git` },
          },
        },
        "flag-C-inside": {
          expected: isGit,
          invocation: {
            args: ["-C", root, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "flag-C-outside": {
          expected: false,
          invocation: {
            args: ["-C", decoyDir, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "flag-git-dir-inside": {
          expected: isGit,
          invocation: {
            args: [`--git-dir=${root}/.git`, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "flag-work-tree-common": {
          expected: isGit,
          invocation: {
            args: ["--work-tree", commonDir, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "positional-inside": {
          expected: isGit,
          invocation: {
            args: ["clone", root, `${tempDir}/clone`],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "shell-inside": {
          expected: isGit,
          invocation: {
            command: `${gitCommand} status`,
            cwd: root,
            shell: true,
          },
        },
        "shell-outside": {
          expected: false,
          invocation: {
            command: `${gitCommand} init -q`,
            cwd: tempDir,
            shell: true,
          },
        },
        "shell-redirect": {
          expected: isGit,
          invocation: {
            command: `${gitCommand} -C ${decoyDir} status`,
            cwd: tempDir,
            shell: true,
          },
        },
      };

      const entry = cases[mode];
      if (entry === undefined) {
        throw new Error(`Unexpected mode: ${mode}`);
      }
      const { expected, invocation } = entry;
      const traced = {
        commands: [gitCommand],
        invocations: [invocation],
        read: [],
        scripts: [],
        test: `${root}/packages/a/src/tests/t.test.ts`,
      };
      expect(touchesRepository(root, traced, commonDir)).toBe(expected);
      expect(
        reachedOf(root, "packages/a", traced, 1, () => false, commonDir)
          .repository
      ).toBe(expected);
    }
  );
});

describe("scoped reads_repository checks", () => {
  it.effect.prop(
    "pick a scoped repository test iff a changed file falls under one of its scopes, while unscoped repository tests still run for every change",
    {
      changedFile: element([
        "research/steps/88-es-sources.json",
        "history/notes/foo.json",
        "docs-model/pages/intro.json",
        "packages/examples/demo.json",
        "packages/history/src/record.ts",
      ]),
      scopes: someOf(["history", "docs-model", "packages/examples"]),
    },
    ({ changedFile, scopes }) =>
      Effect.gen(function* () {
        const scopedTest = "packages/x/src/tests/scoped.test.ts";
        const unscopedTest = "packages/x/src/tests/unscoped.test.ts";
        const m: ReachMap = {
          commit: "c0",
          tests: [
            {
              package: "packages/x",
              packages: [],
              reaches: [scopedTest],
              repository: true,
              scopes,
              seconds: 5,
              test: scopedTest,
            },
            {
              package: "packages/x",
              packages: [],
              reaches: [unscopedTest],
              repository: true,
              seconds: 5,
              test: unscopedTest,
            },
          ],
        };
        const got = yield* pick(
          yield* Effect.promise(() => lion),
          m,
          [{ files: [changedFile], id: "c" }],
          []
        );
        const picked = got.tests.c ?? [];
        expect(picked).toContain(unscopedTest);
        const shouldPickScoped =
          scopes.length === 0 ||
          scopes.some((s) => matchesRepositoryScope(changedFile, s));
        expect(picked.includes(scopedTest)).toBe(shouldPickScoped);
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "pick history.ts check via runs_probes whenever a file read by a probe changes, and skip all four scoped checks for unrelated research files",
    {
      probePath: element([
        "research/steps/01-frame.src.json",
        "packages/metrics/src/reach.ts",
      ]),
      unrelatedFile: element([
        "research/runs/everystate/report.md",
        "research/steps/88-es-sources.json",
      ]),
    },
    ({ probePath, unrelatedFile }) =>
      Effect.gen(function* () {
        const historyCheck = "packages/history: bun run history.ts check";
        const repoTest = "packages/history/src/tests/repository.test.ts";
        const docsCheck =
          "packages/site-runtime: bun run build-docs.ts --check";
        const artifactsCheck =
          "packages/site-runtime: bun run build-artifacts.ts --check";
        const m: ReachMap = {
          commit: "c0",
          tests: [historyCheck, repoTest, docsCheck, artifactsCheck].map(
            (test) => ({
              package: test.startsWith("packages/history")
                ? "packages/history"
                : "packages/site-runtime",
              packages: [],
              reaches: [],
              repository: true,
              seconds: 5,
              test,
            })
          ),
        };
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          m,
          [
            { files: [probePath], id: "probed" },
            { files: [unrelatedFile], id: "unrelated" },
          ],
          [],
          [],
          {
            predicts: [["r1", "c1"]],
            reads: [["c1", probePath]],
          }
        );
        expect(got.tests.probed ?? []).toContain(historyCheck);
        expect(got.tests.unrelated ?? []).toEqual([]);
        expect(READS_SCOPE_MAP.has(repoTest)).toBe(true);
        expect(READS_SCOPE_MAP.has(docsCheck)).toBe(true);
        expect(READS_SCOPE_MAP.has(artifactsCheck)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "lockPackageSegments preserves scoped package names across nested bun.lock keys",
    {
      nest: word,
      pkg: word,
      scope: word,
    },
    ({ nest, pkg, scope }) => {
      expect(lockPackageSegments(`@${scope}/${pkg}`)).toEqual([
        `@${scope}/${pkg}`,
      ]);
      expect(
        lockPackageSegments(`@${scope}/${pkg}/${nest}/@types/${pkg}`)
      ).toEqual([`@${scope}/${pkg}`, nest, `@types/${pkg}`]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "classifyScopedRootChange scopes workspace-only, type-only, and hoisting-only bun.lock diffs while falling back on root or runtime version changes",
    {
      mode: element([
        "workspace-dev-and-types-and-hoist",
        "root-workspace-changed",
        "shared-runtime-version-changed",
        "lockfile-version-changed",
      ]),
      ws: element(["agent", "cli", "examples", "site-runtime"]),
    },
    ({ mode, ws }) => {
      const known = [
        "packages/agent",
        "packages/cli",
        "packages/core",
        "packages/examples",
        "packages/metrics",
        "packages/site-runtime",
      ];
      const before = `{
        "lockfileVersion": 1,
        "workspaces": {
          "": { "dependencies": { "turbo": "^2.8.20", }, },
          "packages/${ws}": { "devDependencies": { "@types/bun": "latest", }, },
        },
        "packages": {
          "@types/bun": ["@types/bun@1.4.2", "", {}, "sha"],
          "tinyexec": ["tinyexec@1.3.1", "", {}, "sha"],
          "vitest/tinyexec": ["tinyexec@1.3.0", "", {}, "sha"],
          "effect": ["effect@4.1.2", "", {}, "sha"],
        },
      }`;
      const afterByMode: Record<typeof mode, string> = {
        "lockfile-version-changed": before.replace(
          '"lockfileVersion": 1',
          '"lockfileVersion": 2'
        ),
        "root-workspace-changed": before.replace(
          '"turbo": "^2.8.20"',
          '"turbo": "^2.9.0"'
        ),
        "shared-runtime-version-changed": before.replace(
          '"effect@4.1.2"',
          '"effect@4.2.0"'
        ),
        "workspace-dev-and-types-and-hoist": `{
          "lockfileVersion": 1,
          "workspaces": {
            "": { "dependencies": { "turbo": "^2.8.20", }, },
            "packages/${ws}": { "devDependencies": { "@types/bun": "latest", "vitest": "^5.0.1", }, },
          },
          "packages": {
            "@types/bun": ["@types/bun@1.4.5", "", {}, "sha"],
            "tinyexec": ["tinyexec@1.3.0", "", {}, "sha"],
            "nypm/tinyexec": ["tinyexec@1.3.1", "", {}, "sha"],
            "effect": ["effect@4.1.2", "", {}, "sha"],
          },
        }`,
      };
      const result = classifyScopedRootChange(
        "bun.lock",
        before,
        afterByMode[mode],
        known
      );
      if (mode === "workspace-dev-and-types-and-hoist") {
        expect(result).toEqual({
          packages: [`packages/${ws}`, "packages/metrics"].sort(),
          scoped: true,
        });
      } else {
        expect(result).toEqual({ scoped: false });
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "classifyScopedRootChange scopes hoisted third-party bun.lock changes via transitive reverse-reachability and falls back on root or unreachable keys",
    {
      hasDependentWs: boolean,
      scenario: element([
        "leaf-transitive",
        "shared-with-core",
        "root-dep",
        "orphaned-pkg",
      ] as const),
      ws: element(["agent", "repl", "ui"] as const),
    },
    ({ hasDependentWs, scenario, ws }) => {
      const known = [
        "packages/agent",
        "packages/cli",
        "packages/core",
        "packages/metrics",
        "packages/repl",
        "packages/ui",
      ];
      const wsDir = `packages/${ws}`;
      const wsName = `@lionlang/${ws}`;
      const beforeObj = {
        lockfileVersion: 1,
        packages: {
          "leaf-dep": [
            "leaf-dep@1.0.0",
            "",
            { dependencies: { sdk: "^1.0.0" } },
            "sha",
          ],
          "orphan-dep": ["orphan-dep@1.0.0", "", {}, "sha"],
          "root-tool": ["root-tool@1.0.0", "", {}, "sha"],
          sdk: ["sdk@1.0.0", "", {}, "sha"],
          "shared-lib": ["shared-lib@1.0.0", "", {}, "sha"],
        },
        workspaces: {
          "": { dependencies: { "root-tool": "^1.0.0" } },
          "packages/cli": {
            dependencies: hasDependentWs ? { [wsName]: "workspace:*" } : {},
            name: "@lionlang/cli",
          },
          "packages/core": {
            dependencies: { "shared-lib": "^1.0.0" },
            name: "@lionlang/core",
          },
          [wsDir]: {
            dependencies: { "leaf-dep": "^1.0.0", "shared-lib": "^1.0.0" },
            name: wsName,
          },
        },
      };
      const afterObj = structuredClone(beforeObj);
      if (scenario === "leaf-transitive") {
        afterObj.packages.sdk = ["sdk@2.0.0", "", {}, "sha2"];
      } else if (scenario === "shared-with-core") {
        afterObj.packages["shared-lib"] = ["shared-lib@2.0.0", "", {}, "sha2"];
      } else if (scenario === "root-dep") {
        afterObj.packages["root-tool"] = ["root-tool@2.0.0", "", {}, "sha2"];
      } else {
        afterObj.packages["orphan-dep"] = ["orphan-dep@2.0.0", "", {}, "sha2"];
      }

      const graph = buildLockReverseGraph(
        beforeObj.workspaces,
        beforeObj.packages
      );
      const reachedSdk = reachableWorkspacesForLockKey("sdk", graph);
      expect(reachedSdk.has(wsDir)).toBe(true);
      expect(reachedSdk.has("packages/cli")).toBe(hasDependentWs);
      expect(reachedSdk.has("packages/core")).toBe(false);

      const res = classifyScopedRootChange(
        "bun.lock",
        JSON.stringify(beforeObj),
        JSON.stringify(afterObj),
        known
      );
      if (scenario === "leaf-transitive") {
        const expected = [
          wsDir,
          "packages/metrics",
          ...(hasDependentWs ? ["packages/cli"] : []),
        ].sort();
        expect(res).toEqual({ packages: expected, scoped: true });
      } else if (scenario === "shared-with-core") {
        const expected = [
          wsDir,
          "packages/core",
          "packages/metrics",
          ...(hasDependentWs ? ["packages/cli"] : []),
        ].sort();
        expect(res).toEqual({ packages: expected, scoped: true });
      } else {
        expect(res).toEqual({ scoped: false });
      }
    },
    { arbitrary: { runs: 40 } }
  );
});

describe("merge-commit diff scoping (merge_change)", () => {
  it.prop(
    "classifyMergeFiles keeps conflict = (headToWt intersect mergeHeadToWt) union untracked",
    {
      headToWt: someOf(["a.ts", "b.ts", "c.ts", "CHANGELOG.md"]),
      mergeBaseToHead: someOf(["a.ts", "b.ts", "CHANGELOG.md"]),
      mergeBaseToMergeHead: someOf(["b.ts", "c.ts", "package.json"]),
      mergeHeadToWt: someOf(["a.ts", "b.ts", "c.ts", "CHANGELOG.md"]),
      untracked: someOf(["new.ts", "c.ts"]),
    },
    (input) => {
      const got = classifyMergeFiles(input);
      const mergeHeadSet = new Set(input.mergeHeadToWt);
      const expectedConflict = [
        ...new Set([
          ...input.headToWt.filter((f) => mergeHeadSet.has(f)),
          ...input.untracked,
        ]),
      ].sort();
      expect(got.conflict).toEqual(expectedConflict);
      expect(got.head).toEqual([...new Set(input.mergeBaseToHead)].sort());
      expect(got.other).toEqual(
        [...new Set(input.mergeBaseToMergeHead)].sort()
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it.effect.prop(
    "derives merge picked tests as picked(conflict) union (picked(head) intersect picked(other)), skipping unrelated core tests when main edits root package.json",
    {
      conflictFiles: someOf(["packages/a/src/one.ts", "packages/b/src/two.ts"]),
      headFiles: someOf(["packages/a/src/one.ts", "packages/b/src/two.ts"]),
      otherEditsRoot: Arbitrary.schema(Schema.Boolean),
      otherFiles: someOf(["packages/a/src/one.ts", "packages/b/src/two.ts"]),
    },
    ({ conflictFiles, headFiles, otherEditsRoot, otherFiles }) =>
      Effect.gen(function* () {
        const m: ReachMap = {
          commit: "c0",
          tests: [
            {
              package: "packages/a",
              packages: [],
              reaches: ["packages/a/src/one.ts"],
              repository: false,
              seconds: 5,
              test: "packages/a/src/tests/one.test.ts",
            },
            {
              package: "packages/b",
              packages: [],
              reaches: ["packages/b/src/two.ts"],
              repository: false,
              seconds: 5,
              test: "packages/b/src/tests/two.test.ts",
            },
          ],
        };
        const mergedOther = otherEditsRoot
          ? [...otherFiles, "package.json"]
          : otherFiles;
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          m,
          [
            { files: conflictFiles, id: "mc" },
            { files: headFiles, id: "mh" },
            { files: mergedOther, id: "mo" },
          ],
          [],
          [],
          undefined,
          [{ conflict: "mc", head: "mh", id: "now", other: "mo" }]
        );
        const pc = new Set(got.tests.mc ?? []);
        const ph = new Set(got.tests.mh ?? []);
        const po = new Set(got.tests.mo ?? []);
        const expected = [
          ...new Set([...pc, ...[...ph].filter((t) => po.has(t))]),
        ].sort();
        expect(got.tests.now ?? []).toEqual(expected);

        // When HEAD only touched package a, MERGE_HEAD touched root package.json,
        // and there are no conflicts in b, package b's test must NOT be picked.
        if (
          otherEditsRoot &&
          headFiles.length === 1 &&
          headFiles[0] === "packages/a/src/one.ts" &&
          conflictFiles.length === 0
        ) {
          expect(got.tests.now ?? []).toEqual([
            "packages/a/src/tests/one.test.ts",
          ]);
        }
      }),
    { arbitrary: { runs: 60 } }
  );
});
