import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  GENERATED_PREFIXES,
  HISTORY_OUTPUT_FILES,
  STATIC_GENERATED_FILES,
} from "../generated-paths.ts";
import {
  cleanGitEnv,
  evaluateWorktreeGitHealth,
  gitEnvForCwd,
  REPO_GIT_ENV_KEYS,
} from "../git-env.ts";
import {
  AFFECTED_RULES_PATH,
  clearStaleVitestCaches,
  consumeMergedGeneratedPaths,
  FRICTION_LEDGER_PATH,
  findSemanticMergeRule,
  findSemanticUnionMerger,
  formatCompactLionJson,
  HISTORY_CORE_PATH,
  installMergeDriver,
  isFrictionLedgerPath,
  isMessageRulesPath,
  isPolicyInvariantsPath,
  MESSAGE_RULES_PATH,
  mergeFrictionJson,
  mergeFrictionJsonTexts,
  mergeFrictionLessonsJson,
  mergeLionFactDocJson,
  mergeLionProgramJson,
  mergeMessageRulesJson,
  mergePolicyInvariantsJson,
  mergeResearchReadmeMarkdown,
  POLICY_INVARIANTS_PATH,
  parseHeadParentCount,
  RESEARCH_README_PATH,
  regenActionsFor,
  resolveGeneratedMerge,
  resolveGitDir,
  SEMANTIC_MERGE_RULES,
  SEMANTIC_UNION_MERGERS,
  shouldRegenerateAfterMerge,
  syncVitestCacheWithLockfile,
} from "../merge-driver.ts";
import {
  classifyConflicts,
  extractSpecTarget,
  generatedPathsOf,
  isGeneratedPath,
  resolveFrictionConflictInRepo,
  resolveFrictionConflictsInRepo,
} from "../regen.ts";
import { REPOSITORY } from "../sources.ts";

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
    "mergeFrictionLessonsJson union-merges disjoint additions, respects single-side edits/deletions, and flags true same-id conflicts",
    {
      deleteBase: Schema.Boolean,
      oursId: Arbitrary.schema(Schema.Literals(["ours-a", "ours-b", "ours-c"])),
      sameIdConflict: Schema.Boolean,
      theirsId: Arbitrary.schema(
        Schema.Literals(["theirs-x", "theirs-y", "theirs-z"])
      ),
    },
    ({ deleteBase, oursId, sameIdConflict, theirsId }) => {
      const lesson = (id: string, status: string) => [
        "friction_lesson",
        id,
        "agent",
        "metrics",
        status,
        "AGENTS.md",
        `probe:${id}`,
      ];
      const doc = (items: unknown[][]) =>
        `${JSON.stringify(["begin", ["fact", ...items]], null, 2)}\n`;

      const baseItems = [
        lesson("base-1", "open"),
        lesson("base-2", "promoted"),
      ];
      const oursItems = [
        ...(deleteBase ? [] : [lesson("base-1", "open")]),
        lesson("base-2", sameIdConflict ? "wontfix" : "promoted"),
        lesson(oursId, "promoted"),
      ];
      const theirsItems = [
        lesson("base-1", "open"),
        lesson("base-2", sameIdConflict ? "open" : "promoted"),
        lesson(theirsId, "promoted"),
      ];

      const merged = mergeFrictionLessonsJson(
        doc(baseItems),
        doc(oursItems),
        doc(theirsItems)
      );
      if (sameIdConflict) {
        expect(merged).toBeUndefined();
        return;
      }
      expect(merged).toBeDefined();
      const parsed = JSON.parse(merged as string) as [
        string,
        [string, ...unknown[][]],
      ];
      const ids = parsed[1].slice(1).map((atom) => atom[1]);
      expect(ids).toContain(oursId);
      expect(ids).toContain(theirsId);
      expect(ids).toContain("base-2");
      expect(ids.includes("base-1")).toBe(!deleteBase);
      expect(new Set(ids).size).toBe(ids.length);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "isFrictionLedgerPath matches policy/friction.json and top-level policy/friction/<topic>.json while rejecting nested or non-JSON paths",
    {
      topic: Arbitrary.schema(
        Schema.Literals(["alpha", "merge-driver", "plan-hints"])
      ),
    },
    ({ topic }) => {
      expect(isFrictionLedgerPath("policy/friction.json")).toBe(true);
      expect(isFrictionLedgerPath(`policy/friction/${topic}.json`)).toBe(true);
      expect(isFrictionLedgerPath(`policy/friction/sub/${topic}.json`)).toBe(
        false
      );
      expect(isFrictionLedgerPath(`policy/friction/${topic}.md`)).toBe(false);
      expect(isFrictionLedgerPath("policy/friction/.json")).toBe(false);
      expect(isFrictionLedgerPath("policy/repo-invariants.json")).toBe(false);
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "git merge with lion-generated cleanly union-merges concurrent additions to policy/friction.json and policy/friction/*.json",
    {
      branchSuffix: Arbitrary.schema(Schema.Literals(["alpha", "beta"])),
      mainSuffix: Arbitrary.schema(Schema.Literals(["gamma", "delta"])),
      relPath: Arbitrary.schema(
        Schema.Literals(["policy/friction.json", "policy/friction/shared.json"])
      ),
    },
    ({ branchSuffix, mainSuffix, relPath }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-friction-merge-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      const lesson = (id: string) => [
        "friction_lesson",
        id,
        "agent",
        "metrics",
        "promoted",
        "AGENTS.md",
        `probe:${id}`,
      ];
      const writeFriction = (items: unknown[][]) => {
        mkdirSync(join(root, "policy/friction"), { recursive: true });
        writeFileSync(
          join(root, relPath),
          `${JSON.stringify(["begin", ["fact", ...items]], null, 2)}\n`
        );
      };

      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        expect(git("config", "user.email", "test@lion.local").status).toBe(0);
        expect(git("config", "user.name", "Lion Test").status).toBe(0);

        const driverScript = join(
          REPOSITORY,
          "packages/metrics/merge-generated.ts"
        );
        expect(
          installMergeDriver(root, `bun run ${driverScript} %O %A %B %P`, env)
        ).toBe(true);

        writeFileSync(
          join(root, ".gitattributes"),
          "policy/friction.json merge=lion-generated\npolicy/friction/*.json merge=lion-generated\n"
        );
        const baseLesson = lesson("base-lesson");
        writeFriction([baseLesson]);
        git("add", "-A");
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFriction([baseLesson, lesson(`branch-${branchSuffix}`)]);
        git("add", "-A");
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFriction([baseLesson, lesson(`main-${mainSuffix}`)]);
        git("add", "-A");
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const merged = git("merge", "--no-edit", "main");
        expect(merged.status).toBe(0);
        const content = readFileSync(join(root, relPath), "utf8");
        expect(content).not.toContain("<<<<<<<");
        const parsed = JSON.parse(content) as [
          string,
          [string, ...unknown[][]],
        ];
        const ids = parsed[1].slice(1).map((atom) => atom[1]);
        expect(ids).toEqual([
          "base-lesson",
          `branch-${branchSuffix}`,
          `main-${mainSuffix}`,
        ]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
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

        const fullPath = join(root, FRICTION_LEDGER_PATH);
        spawnSync("mkdir", ["-p", join(root, "policy")]);
        const baseRow = row("base-id", "AGENTS.md", "probe:base");
        writeFileSync(fullPath, doc([baseRow]));
        git("add", FRICTION_LEDGER_PATH);
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          fullPath,
          doc([baseRow, row(`feat-${oursId}`, "feat.ts", `probe:f-${oursId}`)])
        );
        git("add", FRICTION_LEDGER_PATH);
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          fullPath,
          doc([
            baseRow,
            row(`main-${theirsId}`, "main.ts", `probe:m-${theirsId}`),
          ])
        );
        git("add", FRICTION_LEDGER_PATH);
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const resolved = resolveFrictionConflictInRepo(root, mergeFrictionJson);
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

  it.prop(
    "gitEnvForCwd strips REPO_GIT_ENV_KEYS iff cwd differs from repoRoot while preserving unrelated env vars",
    {
      customVal: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      sameDir: Arbitrary.schema(Schema.Boolean),
    },
    ({ customVal, sameDir }) => {
      const repoRoot = "/tmp/lion-repo";
      const cwd = sameDir ? "/tmp/lion-repo" : "/tmp/other-temp-repo";
      const inputEnv: NodeJS.ProcessEnv = {
        CUSTOM_FLAG: customVal,
        GIT_DIR: "/tmp/lion-repo/.git",
        GIT_INDEX_FILE: "/tmp/lion-repo/.git/index",
        GIT_WORK_TREE: "/tmp/lion-repo",
      };
      const result = gitEnvForCwd(cwd, repoRoot, inputEnv);
      expect(result.CUSTOM_FLAG).toBe(customVal);
      for (const key of REPO_GIT_ENV_KEYS) {
        if (sameDir && key in inputEnv) {
          expect(result[key]).toBe(inputEnv[key]);
        } else {
          expect(result[key]).toBeUndefined();
        }
      }
      const cleaned = cleanGitEnv(inputEnv);
      expect(cleaned.CUSTOM_FLAG).toBe(customVal);
      expect(cleaned.GIT_DIR).toBeUndefined();
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "evaluateWorktreeGitHealth flags accidental core.bare=true iff coreBare is true on a working checkout",
    {
      coreBare: Arbitrary.schema(
        Schema.Literals(["true", "true\n", "false", "", "undefined"])
      ),
      hasWorkingCheckout: Arbitrary.schema(Schema.Boolean),
    },
    ({ coreBare, hasWorkingCheckout }) => {
      const health = evaluateWorktreeGitHealth({
        coreBare: coreBare === "undefined" ? undefined : coreBare,
        hasWorkingCheckout,
        repoRoot: "/tmp/lion-wt",
      });
      const shouldFail = coreBare.trim() === "true" && hasWorkingCheckout;
      expect(health.ok).toBe(!shouldFail);
      if (!health.ok) {
        expect(health.bareConfig).toBe(true);
        expect(health.message).toContain("git config core.bare false");
      }
    }
  );

  it.prop(
    "resolveGeneratedMerge and resolveFrictionConflictsInRepo handle both root and per-topic friction ledgers through the canonical mergeFrictionJson",
    {
      oursId: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      theirsId: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      topic: Arbitrary.schema(Schema.Literals(["alpha", "beta", "gamma"])),
    },
    ({ oursId, theirsId, topic }) => {
      const topicLedger = `policy/friction/${topic}.json`;
      const root = mkdtempSync(join(tmpdir(), "lion-multi-friction-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      try {
        const basePath = join(root, "base.json");
        const curPath = join(root, "current.json");
        const othPath = join(root, "other.json");
        const baseRow = row("base-id", "AGENTS.md", "probe:base");
        writeFileSync(basePath, doc([baseRow]));
        writeFileSync(
          curPath,
          doc([baseRow, row(`cur-${oursId}`, "cur.ts", `probe:c-${oursId}`)])
        );
        writeFileSync(
          othPath,
          doc([
            baseRow,
            row(`oth-${theirsId}`, "oth.ts", `probe:o-${theirsId}`),
          ])
        );
        resolveGeneratedMerge({
          basePath,
          currentPath: curPath,
          otherPath: othPath,
          repoPath: topicLedger,
        });
        const mergedDriverText = readFileSync(curPath, "utf8");
        expect(mergedDriverText).toContain(`"cur-${oursId}"`);
        expect(mergedDriverText).toContain(`"oth-${theirsId}"`);

        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        mkdirSync(join(root, "policy/friction"), { recursive: true });
        writeFileSync(join(root, FRICTION_LEDGER_PATH), doc([baseRow]));
        writeFileSync(join(root, topicLedger), doc([baseRow]));
        writeFileSync(join(root, "handwritten.txt"), "base\n");
        git("add", "-A");
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          join(root, FRICTION_LEDGER_PATH),
          doc([baseRow, row(`root-f-${oursId}`, "rf.ts", `probe:rf-${oursId}`)])
        );
        writeFileSync(
          join(root, topicLedger),
          doc([
            baseRow,
            row(`topic-f-${oursId}`, "tf.ts", `probe:tf-${oursId}`),
          ])
        );
        writeFileSync(join(root, "handwritten.txt"), "feature\n");
        git("add", "-A");
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          join(root, FRICTION_LEDGER_PATH),
          doc([
            baseRow,
            row(`root-m-${theirsId}`, "rm.ts", `probe:rm-${theirsId}`),
          ])
        );
        writeFileSync(
          join(root, topicLedger),
          doc([
            baseRow,
            row(`topic-m-${theirsId}`, "tm.ts", `probe:tm-${theirsId}`),
          ])
        );
        writeFileSync(join(root, "handwritten.txt"), "main\n");
        git("add", "-A");
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const outcome = resolveFrictionConflictsInRepo(
          root,
          [FRICTION_LEDGER_PATH, topicLedger, "handwritten.txt"],
          mergeFrictionJson,
          env
        );
        expect(outcome.failed).toEqual([]);
        expect(outcome.resolved).toEqual([FRICTION_LEDGER_PATH, topicLedger]);
        expect(outcome.remaining).toEqual(["handwritten.txt"]);
        expect(readFileSync(join(root, topicLedger), "utf8")).toContain(
          `"topic-m-${theirsId}"`
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );
});

describe("conflict-resilient spec targets and message-rules.json 3-way union merge", () => {
  it.prop(
    "extractSpecTarget and generatedPathsOf keep spec-generated .ts targets classified as generated even when the spec has git conflict markers",
    {
      hasConflictMarkers: Arbitrary.schema(Schema.Boolean),
      modName: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ hasConflictMarkers, modName }) => {
      const target = `packages/core/src/logic/${modName}.ts`;
      const rawSpec = hasConflictMarkers
        ? `{\n  "module": "${modName}",\n  "target": "${target}",\n<<<<<<< HEAD\n  "description": "ours"\n=======\n  "description": "theirs"\n>>>>>>> main\n}\n`
        : JSON.stringify({ module: modName, target }, null, 2);
      expect(extractSpecTarget(rawSpec)).toBe(target);

      const root = mkdtempSync(join(tmpdir(), "lion-conflicted-spec-"));
      try {
        mkdirSync(join(root, "specs"), { recursive: true });
        writeFileSync(join(root, "specs", `${modName}.lion.json`), rawSpec);
        const generatedTargets = generatedPathsOf(root);
        expect(generatedTargets.has(target)).toBe(true);
        const classified = classifyConflicts(
          [`specs/${modName}.lion.json`, target],
          generatedTargets
        );
        expect(classified.generated).toEqual([target]);
        expect(classified.handwritten).toEqual([`specs/${modName}.lion.json`]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "mergeMessageRulesJson cleanly union-merges disjoint stated/kept/reads facts and rejects true same-key conflicts",
    {
      sameRuleConflict: Arbitrary.schema(Schema.Boolean),
      suffixA: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
      suffixB: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
    },
    ({ sameRuleConflict, suffixA, suffixB }) => {
      expect(isMessageRulesPath(MESSAGE_RULES_PATH)).toBe(true);
      expect(isMessageRulesPath("packages/metrics/src/other.json")).toBe(false);
      const makeDoc = (facts: readonly unknown[]) =>
        `${JSON.stringify(
          [
            "begin",
            ["relation", "stated", ["rule", "topic", "says"]],
            ["relation", "reads", ["text", "rule"]],
            ["fact", ...facts],
          ],
          null,
          2
        )}\n`;
      const baseFact = ["stated", "base-rule", "core", ["quote", "base says"]];
      const oursFact = [
        "reads",
        ["quote", `ours message ${suffixA}`],
        "base-rule",
      ];
      const theirsFact = [
        "reads",
        ["quote", `theirs message ${suffixB}`],
        "base-rule",
      ];
      const baseText = makeDoc([baseFact]);
      const oursText = makeDoc([
        sameRuleConflict
          ? ["stated", "base-rule", "core", ["quote", "ours edit"]]
          : baseFact,
        oursFact,
      ]);
      const theirsText = makeDoc([
        sameRuleConflict
          ? ["stated", "base-rule", "core", ["quote", "theirs edit"]]
          : baseFact,
        theirsFact,
      ]);
      const res = mergeMessageRulesJson(baseText, oursText, theirsText);
      if (sameRuleConflict) {
        expect(res.ok).toBe(false);
        expect(res.conflicts).toContain("stated:base-rule");
      } else {
        expect(res.ok).toBe(true);
        expect(res.merged).toBeDefined();
        const merged = res.merged as string;
        expect(merged).toContain(`ours message ${suffixA}`);
        expect(merged).toContain(`theirs message ${suffixB}`);
        // Idempotent under self-merge
        const remerged = mergeMessageRulesJson(merged, merged, merged);
        expect(remerged.ok).toBe(true);
        expect(remerged.merged).toBe(merged);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "resolveFrictionConflictsInRepo auto-merges a live git conflict on packages/metrics/src/message-rules.json",
    {
      oursMsg: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      theirsMsg: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ oursMsg, theirsMsg }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-msg-rules-merge-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      const makeDoc = (facts: readonly unknown[]) =>
        `${JSON.stringify(["begin", ["relation", "reads", ["text", "rule"]], ["fact", ...facts]], null, 2)}\n`;
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
        const fullPath = join(root, MESSAGE_RULES_PATH);
        const baseFact = ["reads", ["quote", "base msg"], "base-rule"];
        writeFileSync(fullPath, makeDoc([baseFact]));
        git("add", MESSAGE_RULES_PATH);
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          fullPath,
          makeDoc([
            baseFact,
            ["reads", ["quote", `feat-${oursMsg}`], "base-rule"],
          ])
        );
        git("add", MESSAGE_RULES_PATH);
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          fullPath,
          makeDoc([
            baseFact,
            ["reads", ["quote", `main-${theirsMsg}`], "base-rule"],
          ])
        );
        git("add", MESSAGE_RULES_PATH);
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const outcome = resolveFrictionConflictsInRepo(
          root,
          [MESSAGE_RULES_PATH],
          mergeFrictionJson,
          env
        );
        expect(outcome.failed).toEqual([]);
        expect(outcome.resolved).toEqual([MESSAGE_RULES_PATH]);
        expect(outcome.remaining).toEqual([]);
        const mergedContent = readFileSync(fullPath, "utf8");
        expect(mergedContent).not.toContain("<<<<<<<");
        expect(mergedContent).toContain(`feat-${oursMsg}`);
        expect(mergedContent).toContain(`main-${theirsMsg}`);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "mergeResearchReadmeMarkdown merges concurrent run-row updates and additions without duplicating or dropping rows, while flagging same-run conflicts",
    {
      conflictSameRun: Schema.Boolean,
      oursNewRun: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      theirsNewRun: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      updateBaseRun: Schema.Boolean,
    },
    ({ conflictSameRun, oursNewRun, theirsNewRun, updateBaseRun }) => {
      const makeReadme = (rows: readonly string[]) =>
        [
          "# Research",
          "",
          "## Runs",
          "",
          "| Run | Steps | Question |",
          "|---|---|---|",
          ...rows,
          "",
          "Footer prose.",
          "",
        ].join("\n");

      const baseRow =
        "| `base-run` (2026-12-01) | `01-br-*` | Initial question. |";
      const oursBaseRow = updateBaseRun
        ? "| `base-run` (2026-12-01) | `01-br-*` to `02-br-*` | Updated on ours. |"
        : baseRow;
      const theirsBaseRow = conflictSameRun
        ? "| `base-run` (2026-12-01) | `01-br-*` to `03-br-*` | Divergent on theirs. |"
        : baseRow;
      const oursAdded = `| \`ours-${oursNewRun}\` (2026-12-02) | \`90-o-*\` | Ours topic. |`;
      const theirsAdded = `| \`theirs-${theirsNewRun}\` (2026-12-02) | \`91-t-*\` | Theirs topic. |`;

      const res = mergeResearchReadmeMarkdown(
        makeReadme([baseRow]),
        makeReadme([oursBaseRow, oursAdded]),
        makeReadme([theirsBaseRow, theirsAdded])
      );

      if (conflictSameRun && updateBaseRun) {
        expect(res.ok).toBe(false);
        expect(res.conflicts).toContain("base-run");
        return;
      }

      expect(res.ok).toBe(true);
      expect(res.merged).toBeDefined();
      const merged = res.merged as string;
      const tableRows = merged
        .split("\n")
        .filter((line) => line.startsWith("| `"));
      expect(tableRows.length).toBe(3);
      expect(merged).toContain(oursAdded);
      expect(merged).toContain(theirsAdded);
      if (updateBaseRun) {
        expect(merged).toContain("Updated on ours.");
        expect(merged).not.toContain("Initial question.");
      } else if (conflictSameRun) {
        expect(merged).toContain("Divergent on theirs.");
      }
      // Byte-for-byte idempotent on self-merge (including the real repo README)
      const selfMerged = mergeResearchReadmeMarkdown(merged, merged, merged);
      expect(selfMerged.ok).toBe(true);
      expect(selfMerged.merged).toBe(merged);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "SEMANTIC_UNION_MERGERS dispatches research/README.md through resolveFrictionConflictsInRepo and round-trips the live repo research/README.md",
    {
      oursRun: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      theirsRun: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ oursRun, theirsRun }) => {
      expect(findSemanticUnionMerger(RESEARCH_README_PATH)?.id).toBe(
        "research-readme"
      );
      expect(SEMANTIC_UNION_MERGERS.map((m) => m.id)).toEqual(
        expect.arrayContaining([
          "friction-ledger",
          "message-rules",
          "research-readme",
        ])
      );
      const liveReadme = readFileSync(
        join(REPOSITORY, RESEARCH_README_PATH),
        "utf8"
      );
      const liveSelf = mergeResearchReadmeMarkdown(
        liveReadme,
        liveReadme,
        liveReadme
      );
      expect(liveSelf.ok).toBe(true);
      expect(liveSelf.merged).toBe(liveReadme);

      const root = mkdtempSync(join(tmpdir(), "lion-research-readme-merge-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      const makeDoc = (rows: readonly string[]) =>
        [
          "# Research",
          "",
          "## Runs",
          "",
          "| Run | Steps | Question |",
          "|---|---|---|",
          ...rows,
          "",
        ].join("\n");
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        mkdirSync(join(root, "research"), { recursive: true });
        const fullPath = join(root, RESEARCH_README_PATH);
        const baseRow = "| `alpha` (2026-12-01) | `01-a-*` | Base. |";
        writeFileSync(fullPath, makeDoc([baseRow]));
        git("add", RESEARCH_README_PATH);
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          fullPath,
          makeDoc([
            "| `alpha` (2026-12-01) | `01-a-*` to `02-a-*` | Updated alpha. |",
            `| \`feat-${oursRun}\` (2026-12-02) | \`90-f-*\` | Feat. |`,
          ])
        );
        git("add", RESEARCH_README_PATH);
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          fullPath,
          makeDoc([
            baseRow,
            `| \`main-${theirsRun}\` (2026-12-02) | \`91-m-*\` | Main. |`,
          ])
        );
        git("add", RESEARCH_README_PATH);
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const outcome = resolveFrictionConflictsInRepo(
          root,
          [RESEARCH_README_PATH],
          mergeFrictionJson,
          env
        );
        expect(outcome.failed).toEqual([]);
        expect(outcome.resolved).toEqual([RESEARCH_README_PATH]);
        expect(outcome.remaining).toEqual([]);
        const merged = readFileSync(fullPath, "utf8");
        expect(merged).not.toContain("<<<<<<<");
        expect(merged).toContain("Updated alpha.");
        expect(merged).toContain(`feat-${oursRun}`);
        expect(merged).toContain(`main-${theirsRun}`);
        expect(
          merged.split("\n").filter((line) => line.startsWith("| `alpha`"))
            .length
        ).toBe(1);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "mergeLionFactDocJson merges arbitrary Lion fact documents cleanly and every SEMANTIC_MERGE_RULES pattern is registered in .gitattributes",
    {
      oursKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      sameKeyConflict: Arbitrary.schema(Schema.Boolean),
      theirsKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ oursKey, sameKeyConflict, theirsKey }) => {
      const attrs = readFileSync(join(REPOSITORY, ".gitattributes"), "utf8");
      for (const rule of SEMANTIC_MERGE_RULES) {
        for (const pattern of rule.gitattributesPatterns) {
          expect(attrs).toContain(`${pattern} merge=lion-generated`);
        }
      }
      expect(findSemanticMergeRule(FRICTION_LEDGER_PATH)?.name).toBe(
        "friction-ledger"
      );
      expect(findSemanticMergeRule("policy/friction/demo.json")?.name).toBe(
        "friction-ledger"
      );
      expect(findSemanticMergeRule(MESSAGE_RULES_PATH)?.name).toBe(
        "message-rules"
      );
      expect(
        findSemanticMergeRule("packages/core/src/index.ts")
      ).toBeUndefined();

      const makeDoc = (facts: readonly unknown[]) =>
        `${JSON.stringify(["begin", ["relation", "item", ["id", "v"]], ["fact", ...facts]], null, 2)}\n`;
      const base = makeDoc([["item", "shared", "v0"]]);
      const ours = makeDoc([
        ["item", "shared", sameKeyConflict ? "v-ours" : "v0"],
        ["item", `o-${oursKey}`, "1"],
      ]);
      const theirs = makeDoc([
        ["item", "shared", sameKeyConflict ? "v-theirs" : "v0"],
        ["item", `t-${theirsKey}`, "2"],
      ]);
      const res = mergeLionFactDocJson(base, ours, theirs, {
        keyOf: (atom) =>
          Array.isArray(atom) &&
          atom[0] === "item" &&
          typeof atom[1] === "string"
            ? atom[1]
            : undefined,
        label: "item",
      });
      if (sameKeyConflict) {
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.conflicts).toEqual(["shared"]);
        }
      } else {
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.merged).toContain(`"o-${oursKey}"`);
          expect(res.merged).toContain(`"t-${theirsKey}"`);
        }
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "syncVitestCacheWithLockfile clears stale root and package Vitest/Vite caches iff bun.lock changes or force is true, keeping caches warm otherwise",
    {
      lockChanged: Arbitrary.schema(Schema.Boolean),
      pkgName: Arbitrary.schema(Schema.Literals(["agent", "core", "metrics"])),
      seed: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ lockChanged, pkgName, seed }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-vitest-cache-sync-"));
      const gitDir = join(root, ".git");
      const rootVitestCache = join(root, "node_modules", ".vitest-cache");
      const pkgViteCache = join(
        root,
        "packages",
        pkgName,
        "node_modules",
        ".vite"
      );
      const pkgVitestCache = join(
        root,
        "packages",
        pkgName,
        "node_modules",
        ".vitest-cache"
      );
      try {
        mkdirSync(gitDir, { recursive: true });
        writeFileSync(join(root, "bun.lock"), `lock-v1-${seed}\n`);

        // First call establishes baseline lockfile hash sentinel.
        syncVitestCacheWithLockfile(root, gitDir);

        // Create caches after baseline is recorded.
        mkdirSync(rootVitestCache, { recursive: true });
        mkdirSync(pkgViteCache, { recursive: true });
        mkdirSync(pkgVitestCache, { recursive: true });
        writeFileSync(join(rootVitestCache, "stale.json"), "{}");
        writeFileSync(join(pkgViteCache, "results.json"), "{}");
        writeFileSync(join(pkgVitestCache, "module.json"), "{}");

        if (lockChanged) {
          writeFileSync(join(root, "bun.lock"), `lock-v2-${seed}\n`);
        }

        const synced = syncVitestCacheWithLockfile(root, gitDir);
        expect(synced.lockChanged).toBe(lockChanged);
        expect(synced.cleared.length === 3).toBe(lockChanged);
        expect(existsSync(rootVitestCache)).toBe(!lockChanged);
        expect(existsSync(pkgViteCache)).toBe(!lockChanged);
        expect(existsSync(pkgVitestCache)).toBe(!lockChanged);

        // Direct clearStaleVitestCaches removes any remaining caches cleanly.
        const remainingCleared = clearStaleVitestCaches(root);
        expect(remainingCleared.length === 3).toBe(!lockChanged);
        expect(existsSync(rootVitestCache)).toBe(false);
        expect(existsSync(pkgViteCache)).toBe(false);
        expect(existsSync(pkgVitestCache)).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "mergeLionProgramJson semantically 3-way merges concurrent relation, rule, and keyed fact additions while rejecting same-key divergence",
    {
      conflictSameKey: Arbitrary.schema(Schema.Boolean),
      oursKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      theirsKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
    },
    ({ conflictSameKey, oursKey, theirsKey }) => {
      const base = JSON.stringify([
        "begin",
        ["relation", "base_rel", ["k"], { key: ["k"] }],
        ["relation", "policy_hint", ["kind", "template"], { key: ["kind"] }],
        ["fact", ["policy_hint", "base-rule", "fix base"]],
        [
          "rule",
          ["policy_violation", "base-rule", "?x", "d"],
          ["base_rel", "?x"],
        ],
      ]);
      const oursKind = `o-${oursKey}`;
      const theirsKind = conflictSameKey ? oursKind : `t-${theirsKey}`;
      const ours = JSON.stringify([
        "begin",
        ["relation", "base_rel", ["k"], { key: ["k"] }],
        ["relation", "policy_hint", ["kind", "template"], { key: ["kind"] }],
        ["relation", `rel_${oursKey}`, ["x"]],
        [
          "fact",
          ["policy_hint", "base-rule", "fix base"],
          ["policy_hint", oursKind, "ours template"],
        ],
        [
          "rule",
          ["policy_violation", "base-rule", "?x", "d"],
          ["base_rel", "?x"],
        ],
        [
          "rule",
          ["policy_violation", oursKind, "?x", "d"],
          [`rel_${oursKey}`, "?x"],
        ],
      ]);
      const theirs = JSON.stringify([
        "begin",
        ["relation", "base_rel", ["k"], { key: ["k"] }],
        ["relation", "policy_hint", ["kind", "template"], { key: ["kind"] }],
        ["relation", `rel_t_${theirsKey}`, ["y"]],
        [
          "fact",
          ["policy_hint", "base-rule", "fix base"],
          ["policy_hint", theirsKind, "theirs template"],
        ],
        [
          "rule",
          ["policy_violation", "base-rule", "?x", "d"],
          ["base_rel", "?x"],
        ],
        [
          "rule",
          ["policy_violation", theirsKind, "?y", "d"],
          [`rel_t_${theirsKey}`, "?y"],
        ],
      ]);

      const merged = mergePolicyInvariantsJson(base, ours, theirs);
      if (conflictSameKey) {
        expect(merged.ok).toBe(false);
        expect(merged.conflicts.some((c) => c.includes(oursKind))).toBe(true);
      } else {
        expect(merged.ok).toBe(true);
        if (merged.ok) {
          expect(merged.merged).toContain(oursKind);
          expect(merged.merged).toContain(theirsKind);
          expect(merged.merged).toContain(`rel_${oursKey}`);
          expect(merged.merged).toContain(`rel_t_${theirsKey}`);
        }
      }

      // Live declarative Lion registries must parse and cleanly self-merge.
      for (const relPath of [
        POLICY_INVARIANTS_PATH,
        AFFECTED_RULES_PATH,
        HISTORY_CORE_PATH,
      ]) {
        const rule = findSemanticMergeRule(relPath);
        expect(rule).toBeDefined();
        const text = readFileSync(join(REPOSITORY, relPath), "utf8");
        const selfMerge = rule?.merge(text, text, text);
        expect(selfMerge?.ok).toBe(true);
        const direct = mergeLionProgramJson(text, text, text);
        expect(direct.ok).toBe(true);
      }
    },
    { arbitrary: { runs: 20 } }
  );
});

describe("policy/repo-invariants.json and policy/invariants/*.json 3-way semantic merge", () => {
  const makePolicyDoc = (forms: readonly unknown[]) =>
    `${JSON.stringify(["begin", ...forms], null, 2)}\n`;

  it.prop(
    "isPolicyInvariantsPath matches policy/repo-invariants.json and top-level policy/invariants/*.json only",
    {
      stem: Arbitrary.schema(Schema.String.check(Schema.isPattern(SUFFIX_RE))),
    },
    ({ stem }) => {
      expect(isPolicyInvariantsPath(POLICY_INVARIANTS_PATH)).toBe(true);
      expect(isPolicyInvariantsPath(`policy/invariants/${stem}.json`)).toBe(
        true
      );
      expect(isPolicyInvariantsPath(`policy/invariants/sub/${stem}.json`)).toBe(
        false
      );
      expect(isPolicyInvariantsPath(`policy/invariants/${stem}.md`)).toBe(
        false
      );
      expect(isPolicyInvariantsPath("policy/friction.json")).toBe(false);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "semantically 3-way merges disjoint relation/rule additions and fails safely on same-relation or same-threshold conflicts",
    {
      oursKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
      sameThresholdConflict: Arbitrary.schema(Schema.Boolean),
      theirsKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
    },
    ({ oursKey, sameThresholdConflict, theirsKey }) => {
      const baseForms = [
        ["relation", "base_rel", ["x"]],
        ["fact", ["complexity_ceiling", 100]],
      ];
      const oursForms = [
        ["relation", "base_rel", ["x"]],
        ["fact", ["complexity_ceiling", sameThresholdConflict ? 95 : 100]],
        ["relation", `ours_${oursKey}`, ["x"]],
        [
          "rule",
          ["policy_violation", `ours-${oursKey}`, "?x", "d"],
          [`ours_${oursKey}`, "?x"],
        ],
      ];
      const theirsForms = [
        ["relation", "base_rel", ["x"]],
        ["fact", ["complexity_ceiling", sameThresholdConflict ? 90 : 100]],
        ["relation", `theirs_${theirsKey}`, ["x"]],
        [
          "rule",
          ["policy_violation", `theirs-${theirsKey}`, "?x", "d"],
          [`theirs_${theirsKey}`, "?x"],
        ],
      ];
      const result = mergePolicyInvariantsJson(
        makePolicyDoc(baseForms),
        makePolicyDoc(oursForms),
        makePolicyDoc(theirsForms)
      );
      if (sameThresholdConflict) {
        expect(result.ok).toBe(false);
        expect(result.conflicts).toContain("threshold:complexity_ceiling");
      } else {
        expect(result.ok).toBe(true);
        expect(result.merged).toContain(`ours_${oursKey}`);
        expect(result.merged).toContain(`theirs_${theirsKey}`);
        expect(result.merged).toContain(`ours-${oursKey}`);
        expect(result.merged).toContain(`theirs-${theirsKey}`);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "resolveFrictionConflictsInRepo resolves a live git merge conflict on policy/repo-invariants.json",
    {
      oursTag: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
      theirsTag: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUFFIX_RE))
      ),
    },
    ({ oursTag, theirsTag }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-policy-merge-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        expect(git("config", "user.email", "test@lion.local").status).toBe(0);
        expect(git("config", "user.name", "Lion Test").status).toBe(0);

        const fullPath = join(root, POLICY_INVARIANTS_PATH);
        mkdirSync(join(root, "policy"), { recursive: true });
        const baseRel = ["relation", "base_rel", ["x"]];
        writeFileSync(fullPath, makePolicyDoc([baseRel]));
        git("add", POLICY_INVARIANTS_PATH);
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        writeFileSync(
          fullPath,
          makePolicyDoc([baseRel, ["relation", `feat_${oursTag}`, ["x"]]])
        );
        git("add", POLICY_INVARIANTS_PATH);
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        writeFileSync(
          fullPath,
          makePolicyDoc([baseRel, ["relation", `main_${theirsTag}`, ["x"]]])
        );
        git("add", POLICY_INVARIANTS_PATH);
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        expect(git("checkout", "-q", "feature").status).toBe(0);
        const mergeRes = git("merge", "--no-commit", "--no-ff", "main");
        expect(mergeRes.status).not.toBe(0);

        const outcome = resolveFrictionConflictsInRepo(
          root,
          [POLICY_INVARIANTS_PATH],
          mergeFrictionJson,
          env
        );
        expect(outcome.failed).toEqual([]);
        expect(outcome.resolved).toEqual([POLICY_INVARIANTS_PATH]);
        expect(outcome.remaining).toEqual([]);
        const mergedContent = readFileSync(fullPath, "utf8");
        expect(mergedContent).not.toContain("<<<<<<<");
        expect(mergedContent).toContain(`feat_${oursTag}`);
        expect(mergedContent).toContain(`main_${theirsTag}`);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "formatCompactLionJson round-trips arbitrary Lion begin programs identically while staying strictly more compact than naive JSON.stringify(doc, null, 2)",
    {
      items: Arbitrary.schema(
        Schema.Array(Schema.String.check(Schema.isPattern(LESSON_ID_RE))).check(
          Schema.isMinLength(2),
          Schema.isMaxLength(8)
        )
      ),
    },
    ({ items }) => {
      const doc = [
        "begin",
        [
          "relation",
          "item_rel",
          ["id", "tag"],
          { certified: true, key: ["id"] },
        ],
        ["fact", ...items.map((id) => ["item_rel", id, `tag-${id}`])],
        ["rule", ["derived", "?id"], ["item_rel", "?id", "?_"]],
      ];
      const compact = formatCompactLionJson(doc);
      const naive = `${JSON.stringify(doc, null, 2)}\n`;
      expect(JSON.parse(compact)).toEqual(doc);
      expect(compact.split("\n").length).toBeLessThan(naive.split("\n").length);
      expect(compact).toContain(
        `["item_rel", "${items[0]}", "tag-${items[0]}"]`
      );
    },
    { arbitrary: { runs: 25 } }
  );
});
