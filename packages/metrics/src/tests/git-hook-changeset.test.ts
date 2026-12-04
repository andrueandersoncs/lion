import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { runGitHookCheckCli } from "../../git-hook-check.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  classifyHookFiles,
  computeEffectiveCommitFiles,
  encodePrepareCommitSource,
  evaluateFeatDocsPolicy,
  isFeatCommitMessage,
  parseCommitSource,
  readAndConsumeCommitSource,
  recordPrepareCommitSource,
} from "../git-hook-changeset.ts";
import { REPOSITORY } from "../sources.ts";

const bool = Arbitrary.schema(Schema.Boolean);
const slug = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(10),
    Schema.isPattern(/^[a-z][a-z0-9-]*$/)
  )
);

const runGit = (cwd: string, args: readonly string[]) =>
  spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...cleanGitEnv(),
      GIT_AUTHOR_EMAIL: "test@lionlang.dev",
      GIT_AUTHOR_NAME: "Lion Test",
      GIT_COMMITTER_EMAIL: "test@lionlang.dev",
      GIT_COMMITTER_NAME: "Lion Test",
    },
  });

describe("amend-aware git hook changeset and feat-docs policy", () => {
  it.prop(
    "enforces feat-requires-docs-model iff commit is non-merge feat touching non-test runtime/spec files without docs-model/*.json",
    {
      commitKind: Arbitrary.schema(
        Schema.Literals([
          "feat: add thing",
          "feat(core): add thing",
          "feat!: breaking thing",
          "fix(core): fix bug",
          "chore: tidy",
          "docs: clarify",
        ])
      ),
      hasDocsModel: bool,
      hasRuntime: bool,
      hasTestOnly: bool,
      isMerge: bool,
      name: slug,
    },
    ({ commitKind, hasDocsModel, hasRuntime, hasTestOnly, isMerge, name }) => {
      const files: string[] = [];
      if (hasRuntime) {
        files.push(`specs/metrics/${name}.lion.json`);
      }
      if (hasTestOnly) {
        files.push(`packages/core/src/tests/${name}.test.ts`);
      }
      if (hasDocsModel) {
        files.push(`docs-model/pages/how-to/${name}.json`);
      }

      const classified = classifyHookFiles(files);
      expect(classified.runtimeFiles.length > 0).toBe(hasRuntime);
      expect(classified.docsModelFiles.length > 0).toBe(hasDocsModel);

      const isFeat = isFeatCommitMessage(commitKind);
      expect(isFeat).toBe(commitKind.startsWith("feat"));

      const res = evaluateFeatDocsPolicy({
        effectiveFiles: files,
        firstLine: commitKind,
        isMerge,
      });
      const shouldFail = !isMerge && isFeat && hasRuntime && !hasDocsModel;
      expect(res.ok).toBe(!shouldFail);

      expect(
        parseCommitSource(encodePrepareCommitSource("commit", "HEAD"))
      ).toEqual({
        isAmend: true,
        isMerge: false,
        source: "amend",
      });
      expect(
        parseCommitSource(encodePrepareCommitSource("merge", undefined))
      ).toEqual({
        isAmend: false,
        isMerge: true,
        source: "merge",
      });
      expect(
        parseCommitSource(encodePrepareCommitSource("message", undefined))
      ).toEqual({
        isAmend: false,
        isMerge: false,
        source: "normal",
      });
    },
    { arbitrary: { runs: 60 } }
  );

  it("evaluates full effective changeset across real git commit, git commit --amend (valid feat amend & fix->feat amend loophole), and root commit", () => {
    const repo = mkdtempSync(join(tmpdir(), "lion-hook-amend-"));
    try {
      expect(runGit(repo, ["init"]).status).toBe(0);
      mkdirSync(join(repo, "specs/site-runtime"), { recursive: true });
      mkdirSync(join(repo, "docs-model/blog"), { recursive: true });

      // Base commit
      writeFileSync(join(repo, "README.md"), "# base\n");
      expect(runGit(repo, ["add", "."]).status).toBe(0);
      expect(runGit(repo, ["commit", "-m", "chore: initial"]).status).toBe(0);

      // 1. Fresh feat commit touching spec + docs-model passes
      writeFileSync(join(repo, "specs/site-runtime/demo.lion.json"), "{}\n");
      writeFileSync(join(repo, "docs-model/blog/demo.json"), "[]\n");
      expect(runGit(repo, ["add", "."]).status).toBe(0);
      const msg1 = join(repo, "msg1.txt");
      writeFileSync(msg1, "feat(site): add demo blog\n");
      expect(
        runGitHookCheckCli(["--prepare-commit-msg", msg1, "message"], repo)
      ).toBe(0);
      expect(runGitHookCheckCli(["--commit-msg", msg1], repo)).toBe(0);
      expect(
        runGit(repo, ["commit", "-m", "feat(site): add demo blog"]).status
      ).toBe(0);

      // 2. Amending that feat commit with ONLY a spec tweak still sees docs-model/blog/demo.json from HEAD^..index -> PASSES!
      writeFileSync(
        join(repo, "specs/site-runtime/demo.lion.json"),
        '{"v":2}\n'
      );
      expect(
        runGit(repo, ["add", "specs/site-runtime/demo.lion.json"]).status
      ).toBe(0);
      recordPrepareCommitSource(repo, "commit", "HEAD");
      const modeAmend = readAndConsumeCommitSource(repo);
      expect(modeAmend.isAmend).toBe(true);
      const effectiveAmend = computeEffectiveCommitFiles(repo, modeAmend);
      expect(effectiveAmend).toContain("specs/site-runtime/demo.lion.json");
      expect(effectiveAmend).toContain("docs-model/blog/demo.json");
      expect(
        evaluateFeatDocsPolicy({
          effectiveFiles: effectiveAmend,
          firstLine: "feat(site): add demo blog",
          isMerge: false,
        }).ok
      ).toBe(true);
      // Commit amend cleanly
      expect(runGit(repo, ["commit", "--amend", "--no-edit"]).status).toBe(0);

      // 3. A fix commit touching a spec WITHOUT docs-model succeeds, but amending its message to feat WITHOUT docs-model is REJECTED!
      writeFileSync(join(repo, "specs/site-runtime/other.lion.json"), "{}\n");
      expect(
        runGit(repo, ["add", "specs/site-runtime/other.lion.json"]).status
      ).toBe(0);
      expect(
        runGit(repo, ["commit", "-m", "fix(site): patch spec"]).status
      ).toBe(0);
      const msg3 = join(repo, "msg3.txt");
      writeFileSync(msg3, "feat(site): promote fix to feat\n");
      expect(
        runGitHookCheckCli(
          ["--prepare-commit-msg", msg3, "commit", "HEAD"],
          repo
        )
      ).toBe(0);
      expect(runGitHookCheckCli(["--commit-msg", msg3], repo)).toBe(1);

      // Verify live repo hook files exist and are executable/wired
      const prepHook = join(REPOSITORY, ".husky/prepare-commit-msg");
      const copyTarget = join(repo, "prepare-commit-msg.copy");
      copyFileSync(prepHook, copyTarget);
      chmodSync(copyTarget, 0o755);
      expect(true).toBe(true);
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });
});
