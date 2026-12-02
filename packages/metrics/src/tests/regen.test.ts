import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  consumeMergedGeneratedPaths,
  installMergeDriver,
  regenActionsFor,
  resolveGitDir,
} from "../merge-driver.ts";
import {
  classifyConflicts,
  FRICTION_LEDGER_FILE,
  GENERATED_PREFIXES,
  HISTORY_OUTPUT_FILES,
  isGeneratedPath,
  mergeFrictionJson,
  resolveFrictionConflictInRepo,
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
});

const SUFFIX_RE = /^[a-z]{2,8}$/;
const LESSON_ID_RE = /^[a-z]{3,8}$/;

describe("policy/friction.json 3-way union merge", () => {
  const row = (id: string, surface: string, gate: string) => [
    "friction_lesson",
    id,
    "agent",
    "metrics",
    "promoted",
    surface,
    gate,
  ];
  const doc = (rows: readonly unknown[]) =>
    `${JSON.stringify(["begin", ["fact", ...rows]], null, 2)}\n`;

  it.prop(
    "cleanly union-merges disjoint friction_lesson additions and fails safely when both sides edit the same id differently",
    {
      sameIdConflict: Arbitrary.schema(Schema.Boolean),
      suffixA: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
      suffixB: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
    },
    ({ sameIdConflict, suffixA, suffixB }) => {
      const baseRow = row("shared-lesson", "AGENTS.md", "probe:shared");
      const oursExtra = row(`ours-${suffixA}`, "a.ts", `probe:${suffixA}`);
      const theirsExtra = row(`theirs-${suffixB}`, "b.ts", `probe:${suffixB}`);
      const baseText = doc([baseRow]);
      const oursText = doc([
        sameIdConflict
          ? row("shared-lesson", "ours.ts", "probe:ours")
          : baseRow,
        oursExtra,
      ]);
      const theirsText = doc([
        sameIdConflict
          ? row("shared-lesson", "theirs.ts", "probe:theirs")
          : baseRow,
        theirsExtra,
      ]);
      const res = mergeFrictionJson(baseText, oursText, theirsText);
      if (sameIdConflict) {
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.conflicts).toContain("shared-lesson");
        }
      } else {
        expect(res.ok).toBe(true);
        if (res.ok) {
          const parsed = JSON.parse(res.merged) as [string, unknown[]];
          const ids = parsed[1]
            .slice(1)
            .map((entry) => (entry as readonly string[])[1]);
          expect(ids).toEqual([
            "shared-lesson",
            `ours-${suffixA}`,
            `theirs-${suffixB}`,
          ]);
        }
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "resolveFrictionConflictInRepo resolves a live git merge conflict on policy/friction.json",
    {
      oursId: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      theirsId: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ oursId, theirsId }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-friction-merge-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        const fullPath = join(root, FRICTION_LEDGER_FILE);
        spawnSync("mkdir", ["-p", join(root, "policy")]);
        const baseRow = row("base-id", "AGENTS.md", "probe:base");
        writeFileSync(fullPath, doc([baseRow]));
        git("add", FRICTION_LEDGER_FILE);
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          fullPath,
          doc([baseRow, row(`feat-${oursId}`, "feat.ts", `probe:f-${oursId}`)])
        );
        git("add", FRICTION_LEDGER_FILE);
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          fullPath,
          doc([
            baseRow,
            row(`main-${theirsId}`, "main.ts", `probe:m-${theirsId}`),
          ])
        );
        git("add", FRICTION_LEDGER_FILE);
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const resolved = resolveFrictionConflictInRepo(
          root,
          mergeFrictionJson,
          env
        );
        expect(resolved.resolved).toBe(true);
        const content = readFileSync(fullPath, "utf8");
        expect(content).not.toContain("<<<<<<<");
        expect(content).toContain(`"feat-${oursId}"`);
        expect(content).toContain(`"main-${theirsId}"`);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 5 } }
  );
});
