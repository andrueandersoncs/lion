/**
 * Property-based tests for the `unsanitized-git-spawn` modular policy invariant
 * and its verified kernel (`git-spawn-env-kernel.ts`).
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  gitSpawnEnvSafe,
  requiresExplicitGitEnv,
} from "../git-spawn-env-kernel.ts";
import { load } from "../lion.ts";
import {
  auditGitSpawnsInSource,
  collectUnsanitizedGitSpawnAtoms,
  unsanitizedGitSpawnExtension,
} from "../policy/unsanitized-git-spawn.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const IDENT_RE = /^[a-z][a-zA-Z0-9]{1,8}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const subcmdArb = Arbitrary.schema(
  Schema.Literals(["init", "clone", "worktree"])
);
const calleeArb = Arbitrary.schema(
  Schema.Literals(["spawnSync", "spawn", "execFileSync", "execFile"])
);

describe("unsanitized-git-spawn modular policy invariant", () => {
  it.prop(
    "auditGitSpawnsInSource flags dynamic-cwd and init/clone/worktree git spawns lacking env, and accepts explicit env or fixed REPOSITORY cwd",
    {
      callee: calleeArb,
      cwdVar: identArb,
      subcmd: subcmdArb,
    },
    ({ callee, cwdVar, subcmd }) => {
      expect(requiresExplicitGitEnv(true, false)).toBe(true);
      expect(requiresExplicitGitEnv(false, true)).toBe(true);
      expect(requiresExplicitGitEnv(false, false)).toBe(false);
      expect(gitSpawnEnvSafe(true, false, false)).toBe(false);
      expect(gitSpawnEnvSafe(false, true, false)).toBe(false);
      expect(gitSpawnEnvSafe(true, true, true)).toBe(true);

      const unsafeDynamic = `${callee}("git", ["status"], { cwd: ${cwdVar}, encoding: "utf8" });\n`;
      expect(
        auditGitSpawnsInSource(
          "packages/metrics/src/tests/sample.test.ts",
          unsafeDynamic
        )
      ).toEqual([
        {
          file: "packages/metrics/src/tests/sample.test.ts",
          line: 1,
          safe: false,
        },
      ]);

      const safeDynamic = `${callee}("git", ["status"], { cwd: ${cwdVar}, env: cleanGitEnv() });\n`;
      expect(
        auditGitSpawnsInSource(
          "packages/metrics/src/tests/sample.test.ts",
          safeDynamic
        )
      ).toEqual([
        {
          file: "packages/metrics/src/tests/sample.test.ts",
          line: 1,
          safe: true,
        },
      ]);

      const unsafeInit = `${callee}("git", ["${subcmd}", "-q"], { cwd: REPOSITORY });\n`;
      expect(
        auditGitSpawnsInSource(
          "packages/metrics/src/tests/init.test.ts",
          unsafeInit
        )
      ).toEqual([
        {
          file: "packages/metrics/src/tests/init.test.ts",
          line: 1,
          safe: false,
        },
      ]);

      const safeRepoRead = `${callee}("git", ["status"], { cwd: REPOSITORY });\n`;
      expect(
        auditGitSpawnsInSource("packages/metrics/src/sample.ts", safeRepoRead)
      ).toEqual([
        { file: "packages/metrics/src/sample.ts", line: 1, safe: true },
      ]);

      // Stage-6: raw process.env or { ...process.env, ... } leaks parent GIT_DIR/GIT_WORK_TREE and must fail closed
      expect(gitSpawnEnvSafe(true, false, true, true)).toBe(false);
      expect(gitSpawnEnvSafe(false, true, true, true)).toBe(false);
      expect(gitSpawnEnvSafe(false, false, true, true)).toBe(true);

      const rawEnvDynamic = `${callee}("git", ["status"], { cwd: ${cwdVar}, env: process.env });\n`;
      expect(
        auditGitSpawnsInSource(
          "packages/metrics/src/tests/raw.test.ts",
          rawEnvDynamic
        )
      ).toEqual([
        {
          file: "packages/metrics/src/tests/raw.test.ts",
          line: 1,
          safe: false,
        },
      ]);

      const spreadEnvInit = `${callee}("git", ["${subcmd}", "-q"], { cwd: ${cwdVar}, env: { ...process.env, GIT_AUTHOR_NAME: "bot" } });\n`;
      expect(
        auditGitSpawnsInSource(
          "packages/metrics/src/tests/spread.test.ts",
          spreadEnvInit
        )
      ).toEqual([
        {
          file: "packages/metrics/src/tests/spread.test.ts",
          line: 1,
          safe: false,
        },
      ]);

      const cleanSpreadInit = `${callee}("git", ["${subcmd}", "-q"], { cwd: ${cwdVar}, env: { ...cleanGitEnv(), GIT_AUTHOR_NAME: "bot" } });\n`;
      expect(
        auditGitSpawnsInSource(
          "packages/metrics/src/tests/clean.test.ts",
          cleanSpreadInit
        )
      ).toEqual([
        {
          file: "packages/metrics/src/tests/clean.test.ts",
          line: 1,
          safe: true,
        },
      ]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Datalog rule flags unsanitized-git-spawn on synthetic unsafe facts and passes cleanly on live repo",
    {
      lineNo: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
      ),
      slug: identArb,
    },
    ({ lineNo, slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const file = `packages/metrics/src/tests/${slug}.test.ts`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [["git_spawn_env", ["quote", file], lineNo, false]],
          })
        );
        const match = report.violations.find(
          (v) => v.kind === "unsanitized-git-spawn" && v.subject === file
        );
        expect(match).toBeDefined();
        expect(match?.detail).toContain(`line ${lineNo}`);
        expect(match?.proofValid).toBe(true);

        const liveAtoms = collectUnsanitizedGitSpawnAtoms(REPOSITORY);
        const liveReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: liveAtoms })
        );
        expect(
          liveReport.violations.filter(
            (v) => v.kind === "unsanitized-git-spawn"
          )
        ).toEqual([]);
        expect(unsanitizedGitSpawnExtension.name).toBe("unsanitized-git-spawn");
      }),
    { arbitrary: { runs: 2 } }
  );
});
