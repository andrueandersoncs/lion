/**
 * Property-based tests for conflict-resilient spec targets and 3-way semantic
 * Lion JSON merge drivers (message-rules, policy invariants, and registries).
 */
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
import { cleanGitEnv } from "../git-env.ts";
import {
  AFFECTED_RULES_PATH,
  clearStaleVitestCaches,
  FRICTION_LEDGER_PATH,
  findSemanticMergeRule,
  findSemanticUnionMerger,
  formatCompactLionJson,
  HISTORY_CORE_PATH,
  isMessageRulesPath,
  isPolicyInvariantsPath,
  MESSAGE_RULES_PATH,
  mergeFrictionJson,
  mergeLionFactDocJson,
  mergeLionProgramJson,
  mergeMessageRulesJson,
  mergePolicyInvariantsJson,
  mergeResearchReadmeMarkdown,
  POLICY_INVARIANTS_PATH,
  RESEARCH_README_PATH,
  SEMANTIC_MERGE_RULES,
  SEMANTIC_UNION_MERGERS,
  syncVitestCacheWithLockfile,
} from "../merge-driver.ts";
import {
  classifyConflicts,
  extractSpecTarget,
  generatedPathsOf,
  resolveFrictionConflictsInRepo,
} from "../regen.ts";
import { REPOSITORY } from "../sources.ts";

const SUFFIX_RE = /^[a-z]{2,8}$/;
const LESSON_ID_RE = /^[a-z]{3,8}$/;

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
      // Concurrent relaxation (105 vs 110 > base 100) must fail closed;
      // concurrent tightening (95 vs 90 <= base 100) joins via ACI min lattice to 90.
      const oursForms = [
        ["relation", "base_rel", ["x"]],
        ["fact", ["complexity_ceiling", sameThresholdConflict ? 105 : 95]],
        ["relation", `ours_${oursKey}`, ["x"]],
        [
          "rule",
          ["policy_violation", `ours-${oursKey}`, "?x", "d"],
          [`ours_${oursKey}`, "?x"],
        ],
      ];
      const theirsForms = [
        ["relation", "base_rel", ["x"]],
        ["fact", ["complexity_ceiling", sameThresholdConflict ? 110 : 90]],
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
        expect(result.merged).toContain("90");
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
