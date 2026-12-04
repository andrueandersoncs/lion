import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditGitignoreForDotLion,
  auditPrecommitForUnsafeGitAdd,
  collectLivingArchAndHookHygieneAtoms,
  livingArchAndHookHygieneExtension,
  REQUIRED_DOT_LION_ALLOWLIST,
} from "../policy/living-arch-and-hook-hygiene.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const requiredEntryArb = Arbitrary.schema(
  Schema.Literals([
    "!.lion/conventions.md",
    "!.lion/evidence.json",
    "!.lion/model.json",
  ] as const)
);

describe("living-arch-and-hook-hygiene modular policy invariant", () => {
  it.prop(
    "auditGitignoreForDotLion flags blanket .lion/ ignores and missing allowlist negations, while allowing .lion/* with full allowlist",
    {
      commentWord: identArb,
      omitted: requiredEntryArb,
    },
    ({ commentWord, omitted }) => {
      expect(
        auditGitignoreForDotLion(
          `# ${commentWord}\n.lion/\n!.lion/model.json\n`
        )
      ).toEqual([".lion/"]);

      expect(auditGitignoreForDotLion("node_modules\n.lion\n")).toEqual([
        ".lion",
      ]);

      const partial = [
        `# ${commentWord}`,
        ".lion/*",
        ...REQUIRED_DOT_LION_ALLOWLIST.filter((entry) => entry !== omitted),
      ].join("\n");
      expect(auditGitignoreForDotLion(partial)).toEqual([`missing ${omitted}`]);

      const valid = [
        `# ${commentWord}`,
        "node_modules",
        ".lion/*",
        ...REQUIRED_DOT_LION_ALLOWLIST,
      ].join("\n");
      expect(auditGitignoreForDotLion(valid)).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "auditPrecommitForUnsafeGitAdd flags bare git add without -u and accepts git add -u and comments",
    {
      argName: identArb,
    },
    ({ argName }) => {
      const unsafe = `#!/bin/sh\n# git add -- ignored comment\ngit add -- "$${argName}"\n`;
      expect(auditPrecommitForUnsafeGitAdd(unsafe)).toEqual([
        `git add -- "$${argName}"`,
      ]);

      const safe = `#!/bin/sh\n# note about git add --\ngit add -u -- "$${argName}"\n`;
      expect(auditPrecommitForUnsafeGitAdd(safe)).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "Datalog rules flag living-arch, gitignore, and pre-commit violations on synthetic facts and live repo passes cleanly",
    {
      pkgSlug: identArb,
      reason: identArb,
    },
    ({ pkgSlug, reason }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const subject = `@lionlang/${pkgSlug}`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "living_arch_problem",
                ["quote", subject],
                ["quote", "reflexion_divergence"],
                ["quote", `unmodeled edge ${reason}`],
              ],
              ["gitignore_blanket_ignores_dot_lion", ["quote", ".lion/"]],
              ["precommit_hook_unsafe_git_add", ["quote", 'git add -- "$@"']],
            ],
          })
        );

        const archHit = report.violations.find(
          (v) =>
            v.kind === "living-arch-reflexion-problem" && v.subject === subject
        );
        expect(archHit).toBeDefined();
        if (archHit !== undefined) {
          expect(archHit.detail).toContain("reflexion_divergence");
          expect(
            livingArchAndHookHygieneExtension.formatHint?.(archHit)
          ).toContain(".lion/model.json");
        }

        const giHit = report.violations.find(
          (v) => v.kind === "gitignore-blanket-ignores-dot-lion"
        );
        expect(giHit).toBeDefined();
        if (giHit !== undefined) {
          expect(
            livingArchAndHookHygieneExtension.formatHint?.(giHit)
          ).toContain(".lion/*");
        }

        const hookHit = report.violations.find(
          (v) => v.kind === "precommit-hook-unsafe-git-add"
        );
        expect(hookHit).toBeDefined();
        if (hookHit !== undefined) {
          expect(
            livingArchAndHookHygieneExtension.formatHint?.(hookHit)
          ).toContain("git add -u");
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it("live repository passes living-arch, .gitignore, and pre-commit hook hygiene with zero violations", () => {
    expect(collectLivingArchAndHookHygieneAtoms(REPOSITORY)).toEqual([]);
  });
});
