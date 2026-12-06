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
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  ARTIFACT_OUTPUT_FILES,
  ARTIFACT_OUTPUT_PREFIXES,
  DOCS_OUTPUT_FILES,
  HISTORY_OUTPUT_FILES,
} from "../generated-paths.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  installMergeDriver,
  isArtifactGeneratedPath,
  regenActionsFor,
} from "../merge-driver.ts";
import { REPOSITORY } from "../sources.ts";

const SLUG_RE = /^[a-z][a-z0-9-]{2,12}$/;

const writeRepoFile = (root: string, relPath: string, content: string) => {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
};

const setupTempMergeRepo = (
  root: string,
  logPath: string,
  env: NodeJS.ProcessEnv,
  trackedPath: string,
  seed: string
) => {
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8", env });

  expect(git("init", "-q", "-b", "main").status).toBe(0);
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");

  const driverScript = join(REPOSITORY, "packages/metrics/merge-generated.ts");
  expect(
    installMergeDriver(root, `bun run ${driverScript} %O %A %B %P`, env)
  ).toBe(true);

  const artifactsOutput = `regenerated-artifacts-${seed}\n`;
  const docsOutput = `regenerated-docs-${seed}\n`;

  writeRepoFile(
    root,
    "package.json",
    JSON.stringify(
      {
        name: "temp-merge-generated-repo",
        private: true,
        scripts: {
          docs: `bun -e 'const fs = require("node:fs"); fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ step: "docs" }) + "\\n"); fs.writeFileSync(${JSON.stringify(join(root, "AGENTS.md"))}, ${JSON.stringify(docsOutput)});'`,
          history: `bun -e 'const fs = require("node:fs"); fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ step: "history" }) + "\\n");'`,
        },
      },
      null,
      2
    )
  );
  writeRepoFile(
    root,
    "packages/site-runtime/package.json",
    JSON.stringify(
      {
        name: "@temp/site-runtime",
        private: true,
        scripts: {
          artifacts: `bun -e 'const fs = require("node:fs"); fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ step: "artifacts" }) + "\\n"); fs.writeFileSync(${JSON.stringify(join(root, trackedPath))}, ${JSON.stringify(artifactsOutput)});'`,
        },
      },
      null,
      2
    )
  );
  writeRepoFile(
    root,
    ".gitattributes",
    [
      "AGENTS.md merge=lion-generated",
      "docs/artifacts/*.html merge=lion-generated",
      "packages/examples/capability-atlas.json merge=lion-generated",
      "",
    ].join("\n")
  );
  writeRepoFile(root, trackedPath, `base-${seed}\n`);
  writeRepoFile(root, "AGENTS.md", `base-docs-${seed}\n`);
  expect(git("add", "-A").status).toBe(0);
  expect(git("commit", "-q", "-m", "base").status).toBe(0);

  expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
  writeRepoFile(root, trackedPath, `feature-${seed}\n`);
  expect(git("add", "-A").status).toBe(0);
  expect(git("commit", "-q", "-m", "feature").status).toBe(0);

  expect(git("checkout", "-q", "main").status).toBe(0);
  writeRepoFile(root, trackedPath, `main-${seed}\n`);
  expect(git("add", "-A").status).toBe(0);
  expect(git("commit", "-q", "-m", "main").status).toBe(0);

  expect(git("checkout", "-q", "feature").status).toBe(0);
  return { artifactsOutput, docsOutput, driverScript, git };
};

const readSteps = (logPath: string): readonly string[] => {
  if (!existsSync(logPath)) {
    return [];
  }
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => (JSON.parse(line) as { readonly step: string }).step);
};

describe("merge-generated site artifacts synchronization", () => {
  it.prop(
    "isArtifactGeneratedPath and regenActionsFor separate site artifact outputs from docs and history outputs",
    {
      artifactFile: Arbitrary.schema(
        Schema.Literals<readonly string[]>([
          ...ARTIFACT_OUTPUT_FILES,
          ...ARTIFACT_OUTPUT_PREFIXES.map(
            (prefix) => `${prefix}capability-atlas.html`
          ),
        ])
      ),
      docFile: Arbitrary.schema(
        Schema.Literals<readonly string[]>(DOCS_OUTPUT_FILES)
      ),
      historyFile: Arbitrary.schema(
        Schema.Literals<readonly string[]>(HISTORY_OUTPUT_FILES)
      ),
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ artifactFile, docFile, historyFile, slug }) => {
      const dynamicArtifact = `docs/artifacts/${slug}.html`;
      expect(isArtifactGeneratedPath(artifactFile)).toBe(true);
      expect(isArtifactGeneratedPath(dynamicArtifact)).toBe(true);
      expect(isArtifactGeneratedPath(docFile)).toBe(false);
      expect(isArtifactGeneratedPath(historyFile)).toBe(false);
      expect(isArtifactGeneratedPath(`packages/metrics/src/${slug}.ts`)).toBe(
        false
      );

      expect(regenActionsFor([artifactFile])).toEqual({
        artifacts: true,
        docs: false,
        history: false,
      });
      expect(regenActionsFor([dynamicArtifact])).toEqual({
        artifacts: true,
        docs: false,
        history: false,
      });
      expect(regenActionsFor([docFile])).toEqual({
        artifacts: false,
        docs: true,
        history: false,
      });
      expect(regenActionsFor([artifactFile, docFile, historyFile])).toEqual({
        artifacts: true,
        docs: true,
        history: true,
      });
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "merge-generated.ts runs `bun run --cwd packages/site-runtime artifacts` in --post-merge and --post-rewrite hooks iff artifact paths were merged",
    {
      hookMode: Arbitrary.schema(
        Schema.Literals(["post-merge", "post-rewrite"])
      ),
      seed: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
      targetKind: Arbitrary.schema(
        Schema.Literals([
          "capability-atlas-json",
          "docs-artifact-html",
          "docs-only",
        ])
      ),
    },
    ({ hookMode, seed, targetKind }) => {
      const outer = mkdtempSync(join(tmpdir(), "lion-merge-artifacts-"));
      const root = join(outer, "repo");
      const logPath = join(outer, "hook-log.jsonl");
      mkdirSync(root, { recursive: true });
      const env = { ...cleanGitEnv(), LION_POST_MERGE_BUILD: "0" };
      const trackedPaths: Record<typeof targetKind, string> = {
        "capability-atlas-json": "packages/examples/capability-atlas.json",
        "docs-artifact-html": `docs/artifacts/${seed}.html`,
        "docs-only": "AGENTS.md",
      };
      const trackedPath = trackedPaths[targetKind];

      try {
        const { artifactsOutput, docsOutput, driverScript, git } =
          setupTempMergeRepo(root, logPath, env, trackedPath, seed);

        if (hookMode === "post-merge") {
          const mergeRes = git("merge", "--no-ff", "--no-edit", "main");
          expect(mergeRes.status).toBe(0);
          const hookRes = spawnSync(
            "bun",
            ["run", driverScript, "--post-merge"],
            { cwd: root, encoding: "utf8", env }
          );
          expect(hookRes.status).toBe(0);
        } else {
          const rebaseRes = git("rebase", "main");
          expect(rebaseRes.status).toBe(0);
          const hookRes = spawnSync(
            "bun",
            ["run", driverScript, "--post-rewrite", "rebase"],
            { cwd: root, encoding: "utf8", env }
          );
          expect(hookRes.status).toBe(0);
        }

        const steps = readSteps(logPath);
        if (targetKind === "docs-only") {
          expect(steps).toEqual(["docs"]);
          expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(
            docsOutput
          );
        } else {
          expect(steps).toEqual(["artifacts"]);
          expect(readFileSync(join(root, trackedPath), "utf8")).toBe(
            artifactsOutput
          );
          if (hookMode === "post-rewrite") {
            expect(git("status", "--porcelain=v1").stdout.trim()).toBe("");
            expect(git("show", `HEAD:${trackedPath}`).stdout).toBe(
              artifactsOutput
            );
          }
        }
      } finally {
        rmSync(outer, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );
});
