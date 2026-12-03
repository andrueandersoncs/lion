import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectPolicyTestFixturesAtoms,
  hasDuplicateRepoFactsStub,
} from "../policy/policy-test-fixtures.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const fileNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,12}$/))
);

const makeInlineStubSource = (comment: string): string =>
  [
    `// ${comment}`,
    "const f = {",
    `  ${"arity"}Entries: [],`,
    `  ${"core"}Exports: [],`,
    `  ${"core"}Modules: [],`,
    `  ${"workspace"}Pkgs: [],`,
    "};",
  ].join("\n");

describe("policy-test-fixtures modular policy invariant", () => {
  it.prop(
    "hasDuplicateRepoFactsStub detects inline RepoFacts stubs iff all core RepoFacts fields are inlined",
    {
      inlineStub: Schema.Boolean,
      testName: fileNameArb,
    },
    ({ inlineStub, testName }) => {
      const source = inlineStub
        ? makeInlineStubSource(testName)
        : `import { emptyFacts } from "./policy-test-helpers.ts";\nconst f = emptyFacts({ coreExports: [] }); // ${testName}\n`;
      expect(hasDuplicateRepoFactsStub(source)).toBe(inlineStub);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Datalog invariant flags policy-test-duplicate-repo-facts iff a test file duplicates inline RepoFacts literals",
    {
      hasDup: Schema.Boolean,
      testName: fileNameArb,
    },
    ({ hasDup, testName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-policy-test-fixtures-"));
        try {
          const testsDir = join(root, "packages/metrics/src/tests");
          mkdirSync(testsDir, { recursive: true });
          writeFileSync(
            join(testsDir, `${testName}.test.ts`),
            hasDup
              ? makeInlineStubSource(testName)
              : 'import { emptyFacts } from "./policy-test-helpers.ts";\nconst f = emptyFacts();\n'
          );
          const extraAtoms = collectPolicyTestFixturesAtoms(root);
          expect(extraAtoms.length).toBe(1);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms,
          });
          const dupViolations = report.violations.filter(
            (v) => v.kind === "policy-test-duplicate-repo-facts"
          );
          expect(dupViolations.length > 0).toBe(hasDup);
          for (const v of dupViolations) {
            const hint = formatPolicyHint(v);
            expect(hint).toBeDefined();
            expect((hint ?? "").includes("policy-test-helpers.ts")).toBe(true);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "live repository passes policy-test-fixtures with zero duplicate RepoFacts stubs",
    { _tick: Schema.Literal(1) },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const extraAtoms = collectPolicyTestFixturesAtoms(REPOSITORY);
        expect(extraAtoms.length).toBeGreaterThan(0);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms,
        });
        const dupViolations = report.violations.filter(
          (v) => v.kind === "policy-test-duplicate-repo-facts"
        );
        expect(dupViolations).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );
});
