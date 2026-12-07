import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditGitignoreForDotLion,
  auditPrecommitForUnsafeGitAdd,
  collectLivingArchAndHookHygieneAtoms,
  evaluateArchModelDatalog,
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

const forbiddenLayerEdgeArb = Arbitrary.schema(
  Schema.Literals([
    "@lionlang/core->@lionlang/cli",
    "@lionlang/core->@lionlang/ui",
    "@lionlang/core->@lionlang/metrics",
    "@lionlang/core->@lionlang/agent",
    "@lionlang/ui->@lionlang/cli",
    "@lionlang/ui->@lionlang/metrics",
    "@lionlang/cli->@lionlang/metrics",
    "@lionlang/agent->@lionlang/metrics",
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

  it.prop(
    "evaluateArchModelDatalog catches every forbidden cross-layer edge and injected package cycle in .lion/model.json",
    {
      pair: forbiddenLayerEdgeArb,
      slugA: identArb,
      slugB: identArb,
    },
    ({ pair, slugA, slugB }) => {
      const [src, tgt] = pair.split("->") as [string, string];
      const baseModel = JSON.parse(
        readFileSync(join(REPOSITORY, ".lion", "model.json"), "utf8")
      ) as unknown[];

      const withForbidden = [
        ...baseModel,
        ["fact", ["edge", src, tgt, "import", "planned", ""]],
      ];
      const lvProblems = evaluateArchModelDatalog(
        JSON.stringify(withForbidden)
      );
      expect(
        lvProblems.some(
          (p) =>
            p.kind === "layer_violation" && p.subject === `${src} -> ${tgt}`
        )
      ).toBe(true);

      const nodeA = `@demo/${slugA}a`;
      const nodeB = `@demo/${slugB}b`;
      const withCycle = [
        ...baseModel,
        [
          "fact",
          ["edge", nodeA, nodeB, "import", "observed", ""],
          ["edge", nodeB, nodeA, "import", "observed", ""],
        ],
      ];
      const cycleProblems = evaluateArchModelDatalog(JSON.stringify(withCycle));
      expect(
        cycleProblems.some((p) => p.kind === "in_cycle" && p.subject === nodeA)
      ).toBe(true);
      expect(
        cycleProblems.some((p) => p.kind === "in_cycle" && p.subject === nodeB)
      ).toBe(true);
    },
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "Datalog rules flag living-arch, layer_violation, in_cycle, gitignore, and pre-commit violations end-to-end",
    {
      pair: forbiddenLayerEdgeArb,
      pkgSlug: identArb,
      reason: identArb,
    },
    ({ pair, pkgSlug, reason }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const subject = `@lionlang/${pkgSlug}`;
        const [src, tgt] = pair.split("->") as [string, string];
        const tmp = mkdtempSync(join(tmpdir(), "lion-arch-policy-"));
        try {
          mkdirSync(join(tmp, ".lion"), { recursive: true });
          const baseModel = JSON.parse(
            readFileSync(join(REPOSITORY, ".lion", "model.json"), "utf8")
          ) as unknown[];
          const mutated = [
            ...baseModel,
            ["fact", ["edge", src, tgt, "import", "planned", ""]],
          ];
          writeFileSync(
            join(tmp, ".lion", "model.json"),
            JSON.stringify(mutated),
            "utf8"
          );
          const collected = collectLivingArchAndHookHygieneAtoms(tmp);
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: [
                ...collected,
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

          const lvHit = report.violations.find(
            (v) =>
              v.kind === "living-arch-reflexion-problem" &&
              v.subject === `${src} -> ${tgt}` &&
              v.detail.includes("layer_violation")
          );
          expect(lvHit).toBeDefined();

          const archHit = report.violations.find(
            (v) =>
              v.kind === "living-arch-reflexion-problem" &&
              v.subject === subject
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
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it("live repository passes living-arch, Datalog layer/cycle invariants, .gitignore, and pre-commit hook hygiene with zero violations", () => {
    const modelRaw = readFileSync(
      join(REPOSITORY, ".lion", "model.json"),
      "utf8"
    );
    expect(evaluateArchModelDatalog(modelRaw)).toEqual([]);
    expect(collectLivingArchAndHookHygieneAtoms(REPOSITORY)).toEqual([]);
  });
});
