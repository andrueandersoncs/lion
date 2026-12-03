/**
 * Property-based tests for the modular `tooling-modularity-guards` policy
 * extension (`packages/metrics/src/policy/tooling-modularity-guards.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectLegacyPolicyMonolithMetrics,
  collectPolicyExtensionStatuses,
  LEGACY_POLICY_RULES_CEILING,
  POLICY_TEST_LINE_CEILING,
  toolingModularityGuardsExtension,
} from "../policy/tooling-modularity-guards.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension: tooling-modularity-guards", () => {
  it.effect.prop(
    "flags policy-extension-unregistered and policy-extension-missing-test iff a policy extension lacks registration or a dedicated policy-<slug>.test.ts suite",
    {
      hasDedicatedTest: Schema.Boolean,
      registered: Schema.Boolean,
      slug: identArb,
    },
    ({ hasDedicatedTest, registered, slug }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-policy-mod-ext-"));
        try {
          mkdirSync(join(root, "packages/metrics/src/policy"), {
            recursive: true,
          });
          mkdirSync(join(root, "packages/metrics/src/tests"), {
            recursive: true,
          });
          writeFileSync(
            join(root, "packages/metrics/src/policy/types.ts"),
            "export type T = unknown;\n"
          );
          writeFileSync(
            join(root, `packages/metrics/src/policy/${slug}.ts`),
            "export const ext = {};\n"
          );
          writeFileSync(
            join(root, "packages/metrics/src/policy/extensions.ts"),
            registered
              ? `import { ext } from "./${slug}.ts";\nexport const POLICY_EXTENSIONS = [ext];\n`
              : "export const POLICY_EXTENSIONS = [];\n"
          );
          if (hasDedicatedTest) {
            writeFileSync(
              join(root, `packages/metrics/src/tests/policy-${slug}.test.ts`),
              "export {};\n"
            );
          }

          const statuses = collectPolicyExtensionStatuses(root);
          expect(statuses).toEqual([{ hasDedicatedTest, registered, slug }]);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: toolingModularityGuardsExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const unregHit = report.violations.find(
            (v) =>
              v.kind === "policy-extension-unregistered" && v.subject === slug
          );
          const testHit = report.violations.find(
            (v) =>
              v.kind === "policy-extension-missing-test" && v.subject === slug
          );

          expect(unregHit !== undefined).toBe(!registered);
          if (unregHit !== undefined) {
            expect(unregHit.proofValid).toBe(true);
            expect(formatPolicyHint(unregHit)).toContain("extensions.ts");
          }

          expect(testHit !== undefined).toBe(!hasDedicatedTest);
          if (testHit !== undefined) {
            expect(testHit.proofValid).toBe(true);
            expect(formatPolicyHint(testHit)).toContain(
              `policy-${slug}.test.ts`
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "flags legacy-policy-monolith-growth iff policy/repo-invariants.json rules or policy.test.ts lines exceed their frozen ceilings",
    {
      ruleDelta: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 2 }))
      ),
      testLineDelta: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 5 }))
      ),
    },
    ({ ruleDelta, testLineDelta }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-policy-monolith-"));
        try {
          mkdirSync(join(root, "policy"), { recursive: true });
          mkdirSync(join(root, "packages/metrics/src/tests"), {
            recursive: true,
          });
          const ruleCount = LEGACY_POLICY_RULES_CEILING + ruleDelta;
          const rules = Array.from({ length: ruleCount }, (_, i) => [
            "rule",
            ["policy_violation", `k-${i}`, "?x", "d"],
            ["source_file", "?x"],
          ]);
          writeFileSync(
            join(root, "policy/repo-invariants.json"),
            JSON.stringify(["begin", ...rules])
          );
          const lineCount = POLICY_TEST_LINE_CEILING + testLineDelta;
          writeFileSync(
            join(root, "packages/metrics/src/tests/policy.test.ts"),
            Array.from({ length: lineCount }, () => "// line").join("\n")
          );

          const measured = collectLegacyPolicyMonolithMetrics(root);
          expect(measured).toEqual([
            {
              actual: ruleCount,
              ceiling: LEGACY_POLICY_RULES_CEILING,
              metric: "policy_violation_rules",
              path: "policy/repo-invariants.json",
            },
            {
              actual: lineCount,
              ceiling: POLICY_TEST_LINE_CEILING,
              metric: "lines",
              path: "packages/metrics/src/tests/policy.test.ts",
            },
          ]);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: toolingModularityGuardsExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const ruleHit = report.violations.find(
            (v) =>
              v.kind === "legacy-policy-monolith-growth" &&
              v.subject === "policy/repo-invariants.json"
          );
          const testHit = report.violations.find(
            (v) =>
              v.kind === "legacy-policy-monolith-growth" &&
              v.subject === "packages/metrics/src/tests/policy.test.ts"
          );

          expect(ruleHit !== undefined).toBe(ruleDelta > 0);
          if (ruleHit !== undefined) {
            expect(ruleHit.proofValid).toBe(true);
            expect(formatPolicyHint(ruleHit)).toContain("policy/invariants/");
          }

          expect(testHit !== undefined).toBe(testLineDelta > 0);
          if (testHit !== undefined) {
            expect(testHit.proofValid).toBe(true);
            expect(formatPolicyHint(testHit)).toContain(
              "policy-<topic>.test.ts"
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
