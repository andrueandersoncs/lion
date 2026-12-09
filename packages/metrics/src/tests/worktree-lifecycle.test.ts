import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_TOOL_CATALOG } from "@lionlang/agent/context-helpers";
import {
  AGENT_TOOL_SCHEMAS,
  SUBQ_SAVANT_PRICING_PER_MILLION,
} from "@lionlang/agent/models";
import { sanitizedGitEnv } from "@lionlang/agent/subagent-worktree";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import {
  REPO_GIT_ENV_KEYS as REX_REPO_GIT_ENV_KEYS,
  cleanGitEnv as rexCleanGitEnv,
} from "@lionlang/rex/host-security";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv as cliCleanGitEnv } from "../../../cli/src/arch-ops.ts";
import {
  cleanGitEnv,
  gitExec,
  REPO_GIT_ENV_KEYS,
  resolveGitCommonDir,
  writeFileAtomic,
} from "../git-env.ts";
import { SUBQ_DEFAULT_PRICING } from "../jaz-eval-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  removeWorktreeCleanly,
  resolveRepoPathSafeMetrics,
  runIsolatedSubprocessJson,
  withTempWorktree,
} from "../worktree-lifecycle.ts";
import {
  CANONICAL_GIT_ENV_STRIP_MIN_COUNT,
  clampWorktreeInstallTimeoutMs,
  isCompleteGitEnvStripCount,
  isSafeRepoPathDecision,
  isWorktreeCleanupRequired,
  shouldFallbackOnlineInstall,
  WORKTREE_INSTALL_MAX_TIMEOUT_MS,
  WORKTREE_INSTALL_MIN_TIMEOUT_MS,
} from "../worktree-lifecycle-kernel.ts";

const CUSTOM_ENV_KEY_RE = /^CUSTOM_[A-Z]{2,8}$/;
const SUBDIR_NAME_RE = /^[a-z]{2,8}$/;

const CANONICAL_15_GIT_ENV_KEYS = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
] as const;

const initTempGitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-wt-lifecycle-test-"));
  const env = cleanGitEnv();
  execFileSync("git", ["init", "-q"], { cwd: dir, env });
  execFileSync("git", ["config", "user.email", "test@lionlang.dev"], {
    cwd: dir,
    env,
  });
  execFileSync("git", ["config", "user.name", "Lion Test"], { cwd: dir, env });
  writeFileSync(join(dir, "README.md"), "# test\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: dir, env });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir, env });
  return dir;
};

describe("unified git-env, atomic FS, worktree lifecycle, SubQ pricing, and agent tool catalog", () => {
  it.prop(
    "cleanGitEnv strips all 15 canonical GIT_* keys while preserving arbitrary non-git environment variables",
    {
      customKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(CUSTOM_ENV_KEY_RE))
      ),
      customVal: Arbitrary.schema(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(24))
      ),
      gitKey: Arbitrary.schema(Schema.Literals([...CANONICAL_15_GIT_ENV_KEYS])),
    },
    ({ customKey, customVal, gitKey }) => {
      expect(REPO_GIT_ENV_KEYS.size).toBe(15);
      expect(REX_REPO_GIT_ENV_KEYS).toEqual(REPO_GIT_ENV_KEYS);
      expect(isCompleteGitEnvStripCount(REPO_GIT_ENV_KEYS.size)).toBe(true);
      const dirty: NodeJS.ProcessEnv = {
        [customKey]: customVal,
        [gitKey]: "/tmp/leaked-git-hook-override",
      };
      const cleaned = cleanGitEnv(dirty);
      expect(cleaned[gitKey]).toBeUndefined();
      expect(cleaned[customKey]).toBe(customVal);
      expect(rexCleanGitEnv(dirty)).toEqual(cleaned);
      expect(cliCleanGitEnv(dirty)).toEqual(cleaned);
      expect(sanitizedGitEnv(dirty)).toEqual(cleaned);

      // Verify cli and agent scrubbers also strip all 15 vars including GIT_IMPLICIT_WORK_TREE
      const prev = process.env[gitKey];
      try {
        process.env[gitKey] = "/tmp/leaked-hook";
        const cliCleaned = cliCleanGitEnv();
        const agentCleaned = sanitizedGitEnv();
        expect(Object.hasOwn(cliCleaned, gitKey)).toBe(false);
        expect(Object.hasOwn(agentCleaned, gitKey)).toBe(false);
      } finally {
        if (prev === undefined) {
          Reflect.deleteProperty(process.env, gitKey);
        } else {
          process.env[gitKey] = prev;
        }
      }
    }
  );

  it.prop(
    "worktree-lifecycle-kernel enforces bounded install timeouts, fallback rules, teardown triggers, and fail-closed repo path safety",
    {
      bs: Arbitrary.schema(Schema.Boolean),
      cm: Arbitrary.schema(Schema.Boolean),
      created: Arbitrary.schema(Schema.Boolean),
      deny: Arbitrary.schema(Schema.Boolean),
      dirExists: Arbitrary.schema(Schema.Boolean),
      esc: Arbitrary.schema(Schema.Boolean),
      hasLock: Arbitrary.schema(Schema.Boolean),
      rawMs: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ maximum: 1_000_000, minimum: -10_000 })
        )
      ),
      status: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: -1 }))
      ),
      stripCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 30, minimum: 0 }))
      ),
      sym: Arbitrary.schema(Schema.Boolean),
    },
    ({
      bs,
      cm,
      created,
      deny,
      dirExists,
      esc,
      hasLock,
      rawMs,
      status,
      stripCount,
      sym,
    }) => {
      const clamped = clampWorktreeInstallTimeoutMs(rawMs);
      expect(clamped).toBeGreaterThanOrEqual(WORKTREE_INSTALL_MIN_TIMEOUT_MS);
      expect(clamped).toBeLessThanOrEqual(WORKTREE_INSTALL_MAX_TIMEOUT_MS);
      expect(shouldFallbackOnlineInstall(hasLock, status)).toBe(
        hasLock && status !== 0
      );
      expect(isWorktreeCleanupRequired(created, dirExists)).toBe(
        created || dirExists
      );
      expect(isCompleteGitEnvStripCount(stripCount)).toBe(
        stripCount >= CANONICAL_GIT_ENV_STRIP_MIN_COUNT
      );
      expect(isSafeRepoPathDecision(bs, esc, sym, cm, deny)).toBe(
        !(bs || esc || sym || cm || deny)
      );
    }
  );

  it.prop(
    "writeFileAtomic creates parent dirs, writes exact UTF-8 payload, and leaves zero sibling temp files",
    {
      payload: Arbitrary.schema(Schema.String.check(Schema.isMaxLength(200))),
      subDir: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SUBDIR_NAME_RE))
      ),
    },
    ({ payload, subDir }) => {
      const base = mkdtempSync(join(tmpdir(), "lion-atomic-test-"));
      try {
        const target = join(base, subDir, "state.json");
        writeFileAtomic(target, payload, "utf8");
        expect(readFileSync(target, "utf8")).toBe(payload.toWellFormed());
        const siblings = readdirSync(join(base, subDir));
        expect(siblings).toEqual(["state.json"]);
      } finally {
        rmSync(base, { force: true, recursive: true });
      }
    }
  );

  it("withTempWorktree creates, isolates, and always cleans up worktrees even on thrown errors", async () => {
    const repo = initTempGitRepo();
    try {
      const commonDir = resolveGitCommonDir(repo);
      expect(commonDir).toBeDefined();
      const headRes = gitExec(repo, ["rev-parse", "HEAD"]);
      expect(headRes.ok).toBe(true);

      let seenDir = "";
      const okVal = await withTempWorktree(
        {
          detach: true,
          prefix: "lion-wt-ok-",
          pruneOnCleanup: true,
          ref: "HEAD",
          repoRoot: repo,
        },
        (wtDir: string) => {
          seenDir = wtDir;
          expect(existsSync(join(wtDir, "README.md"))).toBe(true);
          return Promise.resolve("done");
        }
      );
      expect(okVal).toBe("done");
      expect(existsSync(seenDir)).toBe(false);

      let errDir = "";
      await expect(
        withTempWorktree(
          {
            detach: true,
            prefix: "lion-wt-err-",
            pruneOnCleanup: true,
            ref: "HEAD",
            repoRoot: repo,
          },
          (wtDir: string) => {
            errDir = wtDir;
            return Promise.reject(new Error("boom"));
          }
        )
      ).rejects.toThrow("boom");
      expect(existsSync(errDir)).toBe(false);
      removeWorktreeCleanly(repo, errDir, { prune: true });
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });

  it("resolveRepoPathSafeMetrics rejects backslashes, escapes, symlinks, case mismatch, and denied prefixes", () => {
    const root = mkdtempSync(join(tmpdir(), "lion-safe-path-"));
    try {
      mkdirSync(join(root, "src"), { recursive: true });
      mkdirSync(join(root, ".lion"), { recursive: true });
      writeFileSync(join(root, "src", "file.txt"), "ok", "utf8");
      writeFileSync(join(root, ".lion", "model.json"), "{}", "utf8");
      symlinkSync(join(root, "src", "file.txt"), join(root, "src", "link.txt"));

      expect(
        resolveRepoPathSafeMetrics(root, "src/file.txt", {
          denyPrefixes: [".lion"],
          exactCase: true,
          rejectSymlinks: true,
        }).ok
      ).toBe(true);
      expect(resolveRepoPathSafeMetrics(root, "src\\file.txt").ok).toBe(false);
      expect(resolveRepoPathSafeMetrics(root, "../outside.txt").ok).toBe(false);
      expect(
        resolveRepoPathSafeMetrics(root, "src/link.txt", {
          rejectSymlinks: true,
        }).ok
      ).toBe(false);
      expect(
        resolveRepoPathSafeMetrics(root, "src/FILE.txt", {
          exactCase: true,
        }).ok
      ).toBe(false);
      expect(
        resolveRepoPathSafeMetrics(root, ".lion/model.json", {
          denyPrefixes: [".lion"],
        }).ok
      ).toBe(false);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("runIsolatedSubprocessJson executes a script and parses its final JSON line", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-iso-sub-"));
    try {
      const script = join(dir, "emit.mjs");
      writeFileSync(
        script,
        'console.log("banner");\nconsole.log(JSON.stringify({ value: 42 }));\n',
        "utf8"
      );
      const res = runIsolatedSubprocessJson<{ readonly value: number }>(
        script,
        []
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.value).toBe(42);
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("jaz-eval SUBQ_DEFAULT_PRICING matches canonical SUBQ_SAVANT_PRICING_PER_MILLION and AGENT_TOOL_SCHEMAS derives descriptions from DEFAULT_TOOL_CATALOG", () => {
    expect(SUBQ_DEFAULT_PRICING).toEqual(SUBQ_SAVANT_PRICING_PER_MILLION);
    expect(SUBQ_DEFAULT_PRICING).toEqual({
      cachedInput: 0.01,
      input: 0.1,
      output: 0.5,
    });

    const catalogNames = DEFAULT_TOOL_CATALOG.map((e) => e.name).sort();
    const schemaNames = Object.keys(AGENT_TOOL_SCHEMAS).sort();
    expect(schemaNames).toEqual(catalogNames);
    for (const entry of DEFAULT_TOOL_CATALOG) {
      const schema = (
        AGENT_TOOL_SCHEMAS as Record<string, { readonly description?: string }>
      )[entry.name];
      expect(schema?.description).toBe(entry.description);
    }
  });

  it.effect(
    "worktree-lifecycle-tla.lion.json proves all 6 formal & TLA+ obligations with proof/valid? = true",
    () =>
      Effect.gen(function* () {
        const tlaProgram = JSON.parse(
          readFileSync(
            join(
              REPOSITORY,
              "packages/metrics/worktree-lifecycle-tla.lion.json"
            ),
            "utf8"
          )
        ) as unknown;
        const results = (yield* run(tlaProgram as never, stdlib)) as readonly {
          readonly holds: boolean;
          readonly kind: string;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(results.length).toBe(6);
        for (const check of results) {
          expect(check.holds, `${check.name} holds`).toBe(true);
          expect(check.valid, `${check.name} valid`).toBe(true);
        }
      })
  );
});
