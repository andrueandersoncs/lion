import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { buildPreCommitRegenSteps } from "../../merge-main.ts";
import { STATIC_GENERATED_FILES } from "../generated-paths.ts";
import {
  classifyPostMergeDirtyFiles,
  DEFAULT_MERGE_RETRIES,
  decideFastForwardRetry,
  discoverBuiltPackagePrefixes,
  isArtifactSourcePath,
  isDependencyManifestPath,
  isDocSourcePath,
  isMutationAnchorSourcePath,
  isSpecExtractTriggerPath,
  MAX_MERGE_RETRIES,
  type MergeConflictKind,
  parseMergeMainArgs,
  parsePorcelainPath,
  planPreCommitMergeRegen,
} from "../merge-main.ts";
import { REPOSITORY } from "../sources.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const bool = Arbitrary.schema(Schema.Boolean);
const branchName = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(24),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
  )
);

describe("merge-main CLI parsing, retry transitions, and pre-commit regen planning", () => {
  it.prop(
    "classifyPostMergeDirtyFiles separates generated-only porcelain lines from handwritten paths",
    {
      genFlag: bool,
      handFlag: bool,
      name: branchName,
      statusPrefix: Arbitrary.schema(
        Schema.Literals([" M ", "M  ", "MM ", "?? ", "A  "])
      ),
    },
    ({ genFlag, handFlag, name, statusPrefix }) => {
      const genPath = "CHANGELOG.md";
      const handPath = `packages/metrics/src/${name}.ts`;
      const generatedPaths = new Set([genPath, "DECISIONS.md", "AGENTS.md"]);
      const lines: string[] = [];
      if (genFlag) {
        lines.push(`${statusPrefix}${genPath}`);
      }
      if (handFlag) {
        lines.push(`${statusPrefix}${handPath}`);
      }
      expect(parsePorcelainPath(`R  old.ts -> ${handPath}`)).toBe(handPath);
      expect(classifyPostMergeDirtyFiles(lines, generatedPaths)).toEqual({
        generated: genFlag ? [genPath] : [],
        handwritten: handFlag ? [handPath] : [],
      });
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "parseMergeMainArgs parses --check/--dry-run and clamps --retries into [0, MAX_MERGE_RETRIES]",
    {
      checkFlag: int(0, 2),
      inlineFormat: bool,
      rawRetries: int(-3, 12),
      specifyRetries: bool,
    },
    ({ checkFlag, inlineFormat, rawRetries, specifyRetries }) => {
      const argv: string[] = [];
      if (checkFlag === 1) {
        argv.push("--check");
      } else if (checkFlag === 2) {
        argv.push("--dry-run");
      }
      if (specifyRetries) {
        if (inlineFormat) {
          argv.push(`--retries=${rawRetries}`);
        } else {
          argv.push("--retries", String(rawRetries));
        }
      }
      const parsed = parseMergeMainArgs(argv);
      expect(parsed.checkOnly).toBe(checkFlag > 0);
      const expectedRetries =
        specifyRetries && rawRetries >= 0
          ? Math.min(MAX_MERGE_RETRIES, rawRetries)
          : DEFAULT_MERGE_RETRIES;
      expect(parsed.maxRetries).toBe(expectedRetries);
      expect(parsed.maxRetries).toBeGreaterThanOrEqual(0);
      expect(parsed.maxRetries).toBeLessThanOrEqual(MAX_MERGE_RETRIES);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "parseMergeMainArgs parses --check, --dry-run, and --wait [seconds] cleanly",
    {
      checkFlag: Arbitrary.schema(
        Schema.Literals(["", "--check", "--dry-run"])
      ),
      equalsStyle: bool,
      seconds: int(-10, 600),
      withWait: bool,
    },
    ({ checkFlag, equalsStyle, seconds, withWait }) => {
      const argv: string[] = [];
      if (checkFlag.length > 0) {
        argv.push(checkFlag);
      }
      if (withWait) {
        if (equalsStyle) {
          argv.push(`--wait=${seconds}`);
        } else {
          argv.push("--wait", String(seconds));
        }
      }
      const parsed = parseMergeMainArgs(argv);
      expect(parsed.checkOnly).toBe(checkFlag.length > 0);
      expect(parsed.waitSeconds).toBe(
        withWait && seconds > 0 ? Math.floor(seconds) : 0
      );
      if (!withWait) {
        expect(parseMergeMainArgs(["--wait"]).waitSeconds).toBe(120);
      }
    }
  );

  it.prop(
    "decideFastForwardRetry aborts immediately on handwritten conflicts or busy main and retries ff races only while attempt < maxRetries",
    {
      attempt: int(0, 8),
      conflictIdx: int(0, 2),
      ffSucceeded: bool,
      mainReadyAfter: bool,
      maxRetries: int(0, 8),
    },
    ({ attempt, conflictIdx, ffSucceeded, mainReadyAfter, maxRetries }) => {
      const kinds: readonly MergeConflictKind[] = [
        "none",
        "generated",
        "handwritten",
      ];
      const mergeConflictKind = kinds[conflictIdx] ?? "none";
      const decision = decideFastForwardRetry({
        attempt,
        ffSucceeded,
        mainReadyAfter,
        maxRetries,
        mergeConflictKind,
      });
      const bounded = Math.min(MAX_MERGE_RETRIES, maxRetries);
      if (mergeConflictKind === "handwritten") {
        expect(decision).toBe("abort-handwritten-conflict");
      } else if (!mainReadyAfter) {
        expect(decision).toBe("abort-main-busy");
      } else if (ffSucceeded) {
        expect(decision).toBe("complete");
      } else if (attempt < bounded) {
        expect(decision).toBe("retry");
      } else {
        expect(decision).toBe("abort-max-retries");
      }
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "planPreCommitMergeRegen separates handwritten conflicts, requests build for core/cli/specs changes, and schedules docs/history regen from conflicts + sentinel",
    {
      coreChanged: bool,
      docsSentinel: bool,
      handwrittenConflict: bool,
      historyConflict: bool,
    },
    ({ coreChanged, docsSentinel, handwrittenConflict, historyConflict }) => {
      const conflicted = [
        ...(historyConflict ? ["CHANGELOG.md"] : []),
        ...(handwrittenConflict ? ["packages/metrics/src/foo.ts"] : []),
      ];
      const sentinelPaths = docsSentinel ? ["AGENTS.md"] : [];
      const changedFiles = coreChanged
        ? ["packages/core/src/modules/db.ts"]
        : ["packages/metrics/src/merge-main.ts"];
      const plan = planPreCommitMergeRegen({
        changedFiles,
        conflicted,
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths,
      });

      expect(plan.handwrittenConflicts).toEqual(
        handwrittenConflict ? ["packages/metrics/src/foo.ts"] : []
      );
      expect(plan.needsBuild).toBe(coreChanged);
      expect(plan.needsDocs).toBe(docsSentinel);
      expect(plan.needsHistory).toBe(historyConflict);
      if (historyConflict) {
        expect(plan.generatedPathsToStage).toContain("CHANGELOG.md");
      }
      if (docsSentinel) {
        expect(plan.generatedPathsToStage).toContain("AGENTS.md");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "planPreCommitMergeRegen triggers needsHistory on clean merges of history sources and needsBuild for all compiled workspace packages",
    {
      buildFile: Arbitrary.schema(
        Schema.Literals([
          "packages/core/src/logic/database.ts",
          "packages/cli/src/index.ts",
          "packages/ui/src/vdom.ts",
          "packages/typesafe-ai/src/index.ts",
          "specs/mod-db.lion.json",
          "README.md",
        ])
      ),
      historySource: Arbitrary.schema(
        Schema.Literals([
          "history/notes/topic.json",
          "history/releases/2026-12-02-core.json",
          "history/research/probes/record.json",
          "history/core.json",
          "history/outputs.json",
          "packages/metrics/src/merge-main.ts",
        ])
      ),
    },
    ({ buildFile, historySource }) => {
      const plan = planPreCommitMergeRegen({
        changedFiles: [buildFile, historySource],
        conflicted: [],
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths: [],
      });
      expect(plan.needsBuild).toBe(buildFile !== "README.md");
      expect(plan.needsHistory).toBe(
        historySource !== "packages/metrics/src/merge-main.ts"
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "discoverBuiltPackagePrefixes derives build triggers dynamically from packages/*/package.json scripts.build plus specs/",
    {
      hasBuildA: bool,
      hasBuildB: bool,
      pkgA: branchName,
      pkgB: branchName,
    },
    ({ hasBuildA, hasBuildB, pkgA, pkgB }) => {
      const nameA = `a-${pkgA}`;
      const nameB = `b-${pkgB}`;
      const root = mkdtempSync(join(tmpdir(), "lion-built-prefixes-"));
      try {
        mkdirSync(join(root, "packages", nameA), { recursive: true });
        mkdirSync(join(root, "packages", nameB), { recursive: true });
        writeFileSync(
          join(root, "packages", nameA, "package.json"),
          JSON.stringify({
            name: `@test/${nameA}`,
            scripts: hasBuildA
              ? { build: "bun run build" }
              : { test: "vitest" },
          })
        );
        writeFileSync(
          join(root, "packages", nameB, "package.json"),
          JSON.stringify({
            name: `@test/${nameB}`,
            scripts: hasBuildB ? { build: "vite build" } : {},
          })
        );
        const prefixes = discoverBuiltPackagePrefixes(root);
        const expected = [
          ...(hasBuildA ? [`packages/${nameA}/`] : []),
          ...(hasBuildB ? [`packages/${nameB}/`] : []),
          "specs/",
        ].sort();
        expect(prefixes).toEqual(expected);

        const planA = planPreCommitMergeRegen({
          buildPrefixes: prefixes,
          changedFiles: [`packages/${nameA}/src/index.ts`],
          conflicted: [],
          generatedTargets: STATIC_GENERATED_FILES,
          sentinelPaths: [],
        });
        expect(planA.needsBuild).toBe(hasBuildA);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }

      const livePrefixes = discoverBuiltPackagePrefixes(REPOSITORY);
      expect(livePrefixes).toContain("packages/core/");
      expect(livePrefixes).toContain("packages/cli/");
      expect(livePrefixes).toContain("packages/site-runtime/");
      expect(livePrefixes).toContain("specs/");
      expect(
        planPreCommitMergeRegen({
          buildPrefixes: livePrefixes,
          changedFiles: ["packages/site-runtime/src/index.ts"],
          conflicted: [],
          generatedTargets: STATIC_GENERATED_FILES,
          sentinelPaths: [],
        }).needsBuild
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "planPreCommitMergeRegen sets needsInstall iff bun.lock or any workspace package.json changed, and needsReanchor iff anchor-bearing sources changed",
    {
      manifestKind: Arbitrary.schema(
        Schema.Literals(["none", "bun.lock", "root-pkg", "workspace-pkg"])
      ),
      pkg: branchName,
      reanchorKind: Arbitrary.schema(
        Schema.Literals([
          "none",
          "spec",
          "core-src",
          "message-rules",
          "mutations",
        ])
      ),
    },
    ({ manifestKind, pkg, reanchorKind }) => {
      const manifestPaths: Record<typeof manifestKind, string> = {
        "bun.lock": "bun.lock",
        none: `packages/${pkg}/src/readme.md`,
        "root-pkg": "package.json",
        "workspace-pkg": `packages/${pkg}/package.json`,
      };
      const manifestFile = manifestPaths[manifestKind];
      expect(isDependencyManifestPath(manifestFile)).toBe(
        manifestKind !== "none"
      );

      const anchorPaths: Record<typeof reanchorKind, string> = {
        "core-src": `packages/core/src/logic/${pkg}.ts`,
        "message-rules": "packages/metrics/src/message-rules.json",
        mutations: "packages/metrics/src/mutations.ts",
        none: `docs-model/${pkg}.json`,
        spec: `specs/${pkg}.lion.json`,
      };
      const anchorFile = anchorPaths[reanchorKind];
      expect(isMutationAnchorSourcePath(anchorFile)).toBe(
        reanchorKind !== "none"
      );

      const plan = planPreCommitMergeRegen({
        changedFiles: [manifestFile, anchorFile],
        conflicted: [],
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths: [],
      });
      expect(plan.needsInstall).toBe(manifestKind !== "none");
      expect(plan.needsReanchor).toBe(reanchorKind !== "none");
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "planPreCommitMergeRegen sets needsDocs iff a doc source changed cleanly or a doc output conflicted/sentineled",
    {
      docKind: Arbitrary.schema(
        Schema.Literals([
          "none",
          "docs-model",
          "site-runtime",
          "release",
          "cli-src",
          "workspace-pkg",
        ])
      ),
      hasDocSentinel: bool,
      stem: branchName,
    },
    ({ docKind, hasDocSentinel, stem }) => {
      const paths: Record<typeof docKind, string> = {
        "cli-src": "packages/cli/src/mcp.ts",
        "docs-model": `docs-model/pages/reference/${stem}.json`,
        none: `packages/agent/src/${stem}.ts`,
        release: `history/releases/2026-12-02-${stem}.json`,
        "site-runtime": `packages/site-runtime/src/${stem}.ts`,
        "workspace-pkg": `packages/${stem}/package.json`,
      };
      const file = paths[docKind];
      expect(isDocSourcePath(file)).toBe(docKind !== "none");

      const plan = planPreCommitMergeRegen({
        changedFiles: [file],
        conflicted: [],
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths: hasDocSentinel ? ["docs/docs.html"] : [],
      });
      expect(plan.needsDocs).toBe(docKind !== "none" || hasDocSentinel);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "planPreCommitMergeRegen sets needsExtract iff merged changes or sentinels touch specs, extractor files, or generated spec targets",
    {
      extractKind: Arbitrary.schema(
        Schema.Literals([
          "none",
          "spec",
          "compiler",
          "manifest",
          "spec-target-changed",
          "spec-target-sentinel",
        ])
      ),
      stem: branchName,
    },
    ({ extractKind, stem }) => {
      const targetPath = `packages/metrics/src/${stem}-extracted.ts`;
      const specTargets = new Set<string>([targetPath]);
      const changedFilesByKind: Record<typeof extractKind, readonly string[]> =
        {
          compiler: ["packages/metrics/src/extract-ts-core.ts"],
          manifest: ["policy/spec-targets.json"],
          none: [`packages/agent/src/${stem}.ts`],
          spec: [`specs/metrics/${stem}.lion.json`],
          "spec-target-changed": [targetPath],
          "spec-target-sentinel": [],
        };
      const sentinelPaths =
        extractKind === "spec-target-sentinel" ? [targetPath] : [];
      const changedFiles = changedFilesByKind[extractKind];

      for (const file of [...changedFiles, ...sentinelPaths]) {
        expect(isSpecExtractTriggerPath(file, specTargets)).toBe(
          extractKind !== "none"
        );
      }

      const plan = planPreCommitMergeRegen({
        changedFiles,
        conflicted: [],
        generatedTargets: new Set([...STATIC_GENERATED_FILES, targetPath]),
        sentinelPaths,
        specTargets,
      });
      expect(plan.needsExtract).toBe(extractKind !== "none");
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "planPreCommitMergeRegen sets needsArtifacts and schedules site-runtime artifacts step when artifact outputs or inputs merge without a full build",
    {
      inputKind: Arbitrary.schema(
        Schema.Literals([
          "none",
          "research",
          "policy-invariant",
          "spec-targets",
          "ui-css",
          "examples",
          "site-runtime",
          "cli-index",
          "specs",
          "docs-only",
        ])
      ),
      outputChannel: Arbitrary.schema(
        Schema.Literals(["none", "conflicted", "sentinel", "changed"])
      ),
      outputKind: Arbitrary.schema(
        Schema.Literals([
          "capability-atlas-json",
          "docs-artifact-html",
          "playground-html",
          "research-html",
          "view-html",
        ])
      ),
      stem: branchName,
    },
    ({ inputKind, outputChannel, outputKind, stem }) => {
      const inputPaths: Record<typeof inputKind, string> = {
        "cli-index": "packages/cli/src/index.ts",
        "docs-only": `docs-model/pages/reference/${stem}.json`,
        examples: `packages/examples/${stem}.json`,
        none: `packages/metrics/src/${stem}.ts`,
        "policy-invariant": `policy/invariants/${stem}.json`,
        research: `research/runs/${stem}/report.md`,
        "site-runtime": `packages/site-runtime/src/${stem}.ts`,
        "spec-targets": "policy/spec-targets.json",
        specs: `specs/metrics/${stem}.lion.json`,
        "ui-css": "packages/ui/src/styles.css",
      };
      const outputPaths: Record<typeof outputKind, string> = {
        "capability-atlas-json": "packages/examples/capability-atlas.json",
        "docs-artifact-html": `docs/artifacts/${stem}.html`,
        "playground-html": "docs/playground.html",
        "research-html": "docs/research.html",
        "view-html": "docs/view.html",
      };
      const inputFile = inputPaths[inputKind];
      const outputFile = outputPaths[outputKind];

      const isArtifactInput = inputKind !== "none" && inputKind !== "docs-only";
      expect(isArtifactSourcePath(inputFile)).toBe(isArtifactInput);

      const changedFiles = [
        inputFile,
        ...(outputChannel === "changed" ? [outputFile] : []),
      ];
      const conflicted = outputChannel === "conflicted" ? [outputFile] : [];
      const sentinelPaths = outputChannel === "sentinel" ? [outputFile] : [];

      const plan = planPreCommitMergeRegen({
        changedFiles,
        conflicted,
        generatedTargets: new Set([...STATIC_GENERATED_FILES, outputFile]),
        sentinelPaths,
      });

      const expectedNeedsArtifacts =
        isArtifactInput || outputChannel !== "none";
      expect(plan.needsArtifacts).toBe(expectedNeedsArtifacts);
      expect(plan.handwrittenConflicts).toEqual([]);

      const activeSteps = buildPreCommitRegenSteps(plan)
        .filter((step) => step.run)
        .map((step) => step.args.join(" "));
      expect(
        activeSteps.includes("run --cwd packages/site-runtime artifacts")
      ).toBe(expectedNeedsArtifacts);

      const expectedNeedsBuild =
        inputKind === "ui-css" ||
        inputKind === "examples" ||
        inputKind === "site-runtime" ||
        inputKind === "cli-index" ||
        inputKind === "specs" ||
        (outputChannel === "changed" && outputKind === "capability-atlas-json");
      expect(plan.needsBuild).toBe(expectedNeedsBuild);
      expect(activeSteps.includes("run build")).toBe(expectedNeedsBuild);

      if (expectedNeedsArtifacts && !expectedNeedsBuild) {
        expect(activeSteps).toContain(
          "run --cwd packages/site-runtime artifacts"
        );
        expect(activeSteps).not.toContain("run build");
      }
      if (expectedNeedsArtifacts && expectedNeedsBuild) {
        expect(activeSteps.indexOf("run build")).toBeLessThan(
          activeSteps.indexOf("run --cwd packages/site-runtime artifacts")
        );
      }
    },
    { arbitrary: { runs: 80 } }
  );
});
