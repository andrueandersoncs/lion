import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  consumeMergedGeneratedPaths,
  installMergeDriver,
  mergeFrictionJsonTexts,
  parseHeadParentCount,
  regenActionsFor,
  resolveGitDir,
  shouldRegenerateAfterMerge,
} from "../merge-driver.ts";
import {
  classifyConflicts,
  GENERATED_PREFIXES,
  HISTORY_OUTPUT_FILES,
  isGeneratedPath,
  STATIC_GENERATED_FILES,
} from "../regen.ts";
import { REPOSITORY } from "../sources.ts";

const REPO_GIT_ENV_KEYS = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_WORK_TREE",
]);

const cleanGitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !REPO_GIT_ENV_KEYS.has(key))
  );

describe("regen conflict classification", () => {
  it.prop(
    "partitions conflicted paths into generated outputs vs handwritten sources without loss",
    {
      extraGenerated: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "packages/core/src/logic/sat-kernel.ts",
            "packages/core/src/numbers/exact-math.ts",
          ])
        )
      ),
      handwritten: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "packages/history/src/plan.ts",
            "packages/ui/src/styles.css",
            "docs-model/repo/agents.json",
          ])
        )
      ),
      prefixPaths: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "docs/artifacts/cloud-iam-spof-auditor.html",
            "guidelines/testing.md",
          ])
        )
      ),
    },
    ({ extraGenerated, handwritten, prefixPaths }) => {
      const targets = new Set<string>([
        ...STATIC_GENERATED_FILES,
        ...extraGenerated,
      ]);
      const all = [...extraGenerated, ...prefixPaths, ...handwritten];
      const { generated, handwritten: kept } = classifyConflicts(all, targets);

      expect(generated.length + kept.length).toBe(all.length);
      for (const path of generated) {
        expect(isGeneratedPath(path, targets)).toBe(true);
      }
      for (const path of kept) {
        expect(isGeneratedPath(path, targets)).toBe(false);
        expect(
          GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix))
        ).toBe(false);
      }
      expect(STATIC_GENERATED_FILES.has("docs/lion-ui.js")).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );
});

describe("lion-generated git merge driver", () => {
  it.prop(
    "classifies regenActionsFor accurately across history outputs, doc outputs, and handwritten files",
    {
      paths: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "CHANGELOG.md",
            "DECISIONS.md",
            "docs/changelog.html",
            "AGENTS.md",
            "guidelines/testing.md",
            "docs/artifacts/demo.html",
            "packages/metrics/src/reach.ts",
          ])
        )
      ),
    },
    ({ paths }) => {
      const actions = regenActionsFor(paths);
      const historySet = new Set<string>(HISTORY_OUTPUT_FILES);
      const expectHistory = paths.some((p) => historySet.has(p));
      const expectDocs = paths.some(
        (p) =>
          !historySet.has(p) &&
          (STATIC_GENERATED_FILES.has(p) ||
            GENERATED_PREFIXES.some((prefix) => p.startsWith(prefix)))
      );
      expect(actions).toEqual({ docs: expectDocs, history: expectHistory });
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "resolves generated file conflicts cleanly on git rebase without conflict markers while preserving handwritten conflicts",
    {
      branchLine: Arbitrary.schema(Schema.String.check(Schema.isMinLength(1))),
      conflictHandwritten: Arbitrary.schema(Schema.Boolean),
      mainLine: Arbitrary.schema(Schema.String.check(Schema.isMinLength(1))),
    },
    ({ branchLine, conflictHandwritten, mainLine }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-merge-driver-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        const driverScript = join(
          REPOSITORY,
          "packages/metrics/merge-generated.ts"
        );
        expect(
          installMergeDriver(root, `bun run ${driverScript} %O %A %B %P`, env)
        ).toBe(true);

        writeFileSync(
          join(root, ".gitattributes"),
          "CHANGELOG.md merge=lion-generated\nDECISIONS.md merge=lion-generated\n"
        );
        writeFileSync(join(root, "CHANGELOG.md"), "# Changelog\nbase\n");
        writeFileSync(join(root, "DECISIONS.md"), "# Decisions\nbase\n");
        writeFileSync(join(root, "handwritten.txt"), "base\n");
        git("add", "-A");
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          join(root, "CHANGELOG.md"),
          `# Changelog\nfeature-${branchLine}\n`
        );
        writeFileSync(
          join(root, "DECISIONS.md"),
          `# Decisions\nfeature-${branchLine}\n`
        );
        if (conflictHandwritten) {
          writeFileSync(
            join(root, "handwritten.txt"),
            `feature-${branchLine}\n`
          );
        }
        git("add", "-A");
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          join(root, "CHANGELOG.md"),
          `# Changelog\nmain-${mainLine}\n`
        );
        writeFileSync(
          join(root, "DECISIONS.md"),
          `# Decisions\nmain-${mainLine}\n`
        );
        if (conflictHandwritten) {
          writeFileSync(join(root, "handwritten.txt"), `main-${mainLine}\n`);
        }
        git("add", "-A");
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const rebased = git("rebase", "main");
        const gitDir = resolveGitDir(root, env);
        expect(gitDir).toBeDefined();

        if (!conflictHandwritten) {
          expect(rebased.status).toBe(0);
          expect(
            readFileSync(join(root, "CHANGELOG.md"), "utf8")
          ).not.toContain("<<<<<<<");
          expect(
            readFileSync(join(root, "DECISIONS.md"), "utf8")
          ).not.toContain("<<<<<<<");
          const merged = consumeMergedGeneratedPaths(gitDir as string);
          if (branchLine !== mainLine) {
            expect(merged).toEqual(["CHANGELOG.md", "DECISIONS.md"]);
          }
        } else if (branchLine !== mainLine) {
          expect(rebased.status).not.toBe(0);
          git("rebase", "--abort");
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "parseHeadParentCount and shouldRegenerateAfterMerge skip post-merge regeneration on fast-forward pulls (<2 parents) while allowing real merges and rebases",
    {
      kind: Arbitrary.schema(Schema.Literals(["merge", "rebase", "other"])),
      parents: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
    },
    ({ kind, parents }) => {
      const shas = Array.from({ length: parents + 1 }, (_, i) => `aaaa000${i}`);
      expect(parseHeadParentCount(`${shas.join(" ")}\n`)).toBe(parents);
      expect(parseHeadParentCount("")).toBe(0);
      expect(shouldRegenerateAfterMerge({ kind, parentCount: parents })).toBe(
        kind !== "merge" || parents >= 2
      );
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "mergeFrictionJsonTexts performs deterministic 3-way union merge by friction_lesson id across concurrent appends and single-sided updates",
    {
      oursIds: Arbitrary.schema(
        Schema.Array(Schema.Literals(["ours-a", "ours-b", "shared-new"]))
      ),
      theirsIds: Arbitrary.schema(
        Schema.Array(Schema.Literals(["theirs-a", "theirs-b", "shared-new"]))
      ),
      updateBaseInTheirs: Arbitrary.schema(Schema.Boolean),
    },
    ({ oursIds, theirsIds, updateBaseInTheirs }) => {
      const lesson = (id: string, gate: string) => [
        "friction_lesson",
        id,
        "agent",
        "metrics",
        "promoted",
        "packages/metrics/src/merge-driver.ts",
        gate,
      ];
      const baseDoc = ["begin", ["fact", lesson("base-1", "probe:base-v1")]];
      const uniqueOurs = [...new Set(oursIds)];
      const uniqueTheirs = [...new Set(theirsIds)];
      const oursDoc = [
        "begin",
        [
          "fact",
          lesson("base-1", "probe:base-v1"),
          ...uniqueOurs.map((id) => lesson(id, `probe:ours-${id}`)),
        ],
      ];
      const theirsDoc = [
        "begin",
        [
          "fact",
          lesson(
            "base-1",
            updateBaseInTheirs ? "probe:base-v2" : "probe:base-v1"
          ),
          ...uniqueTheirs.map((id) => lesson(id, `probe:theirs-${id}`)),
        ],
      ];
      const mergedText = mergeFrictionJsonTexts(
        JSON.stringify(baseDoc, null, 2),
        JSON.stringify(oursDoc, null, 2),
        JSON.stringify(theirsDoc, null, 2)
      );
      const parsed = JSON.parse(mergedText) as [
        string,
        [string, ...unknown[][]],
      ];
      const rows = parsed[1].slice(1) as unknown[][];
      const byId = new Map(rows.map((r) => [String(r[1]), r]));

      const expectedIds = new Set(["base-1", ...uniqueOurs, ...uniqueTheirs]);
      expect(byId.size).toBe(expectedIds.size);
      for (const id of expectedIds) {
        expect(byId.has(id)).toBe(true);
      }
      expect(byId.get("base-1")?.[6]).toBe(
        updateBaseInTheirs ? "probe:base-v2" : "probe:base-v1"
      );
      // Idempotent when re-merged against itself
      expect(mergeFrictionJsonTexts(mergedText, mergedText, mergedText)).toBe(
        mergedText
      );
    },
    { arbitrary: { runs: 40 } }
  );
});
