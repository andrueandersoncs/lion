/**
 * Property-based tests for auto-discovered `POLICY_EXTENSIONS` and the unified
 * `policy-modularity` policy extension (`packages/metrics/src/policy/policy-modularity.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  discoverPolicyExtensionFiles,
  isPolicyExtensionSpec,
  POLICY_EXTENSIONS,
} from "../policy/extensions.ts";
import {
  collectLegacyPolicyMonolithMetrics,
  collectPolicyExtensionStatuses,
  hasExportedPolicyExtensionSpec,
  isValidLionBeginProgram,
  LEGACY_POLICY_RULES_CEILING,
  POLICY_TEST_LINE_CEILING,
  policyModularityExtension,
} from "../policy/policy-modularity.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  identArb,
  identSchema,
  policyProgram,
} from "./policy-test-helpers.ts";

describe("modular policy extension: policy-modularity", () => {
  it.prop(
    "discoverPolicyExtensionFiles excludes registry/type/test files, isPolicyExtensionSpec validates specs, and POLICY_EXTENSIONS auto-discovers modular plugins",
    {
      names: Schema.Array(identSchema).check(Schema.isMaxLength(5)),
    },
    ({ names }) => {
      const unique = [...new Set(names)].sort();
      const dir = mkdtempSync(join(tmpdir(), "lion-policy-ext-"));
      try {
        writeFileSync(join(dir, "extensions.ts"), "export const x = 1;\n");
        writeFileSync(join(dir, "types.ts"), "export type X = number;\n");
        writeFileSync(join(dir, "helper.test.ts"), "export const t = 1;\n");
        writeFileSync(join(dir, "types.d.ts"), "export type D = string;\n");
        for (const name of unique) {
          writeFileSync(join(dir, `${name}.ts`), `export const ${name} = 1;\n`);
        }
        expect(discoverPolicyExtensionFiles(dir)).toEqual(
          unique.map((name) => `${name}.ts`)
        );
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }

      expect(
        isPolicyExtensionSpec({ collectAtoms: () => [], name: "sample" })
      ).toBe(true);
      expect(isPolicyExtensionSpec({ name: "missing-fn" })).toBe(false);
      expect(isPolicyExtensionSpec(null)).toBe(false);

      const liveNames = POLICY_EXTENSIONS.map((ext) => ext.name);
      expect(liveNames).toContain("composite-vitest-tsconfig");
      expect(liveNames).toContain("policy-modularity");
      expect(liveNames).toContain("unscaled-test-timeout");
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces policy-monolith-ratchet, orphan-policy-extension, and malformed-policy-invariant-file with kernel-verified why proofs",
    {
      exceedsMonolith: Schema.Boolean,
      malformedInv: Schema.Boolean,
      orphanExt: Schema.Boolean,
      slug: identArb,
    },
    ({ exceedsMonolith, malformedInv, orphanExt, slug }) =>
      Effect.gen(function* () {
        const extSrc = orphanExt
          ? `export const helper_${slug} = 42;\n`
          : `export const ${slug}Ext = { collectAtoms: () => [], name: "${slug}" };\n`;
        expect(hasExportedPolicyExtensionSpec(extSrc)).toBe(!orphanExt);

        const invSrc = malformedInv
          ? `{"not": "a begin array"}`
          : `["begin", ["relation", "r_${slug}", ["x"]]]`;
        expect(isValidLionBeginProgram(invSrc)).toBe(!malformedInv);

        const lion = yield* load(join(REPOSITORY, CORE));
        const extPath = `packages/metrics/src/policy/${slug}.ts`;
        const invPath = `policy/invariants/${slug}.json`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: [
            [
              "policy_monolith_lines",
              ["quote", "packages/metrics/src/policy.ts"],
              exceedsMonolith ? 9999 : 1500,
            ],
            ["policy_extension_module", ["quote", extPath], !orphanExt],
            ["policy_invariant_file", ["quote", invPath], !malformedInv],
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const monoHit = report.violations.find(
          (v) => v.kind === "policy-monolith-ratchet"
        );
        const orphanHit = report.violations.find(
          (v) => v.kind === "orphan-policy-extension" && v.subject === extPath
        );
        const malformedHit = report.violations.find(
          (v) =>
            v.kind === "malformed-policy-invariant-file" &&
            v.subject === invPath
        );

        expect(monoHit !== undefined).toBe(exceedsMonolith);
        expect(orphanHit !== undefined).toBe(orphanExt);
        expect(malformedHit !== undefined).toBe(malformedInv);
        for (const hit of [monoHit, orphanHit, malformedHit]) {
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toBeDefined();
          }
        }
      }),
    { arbitrary: { runs: 15 } }
  );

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
            `export const ext = { collectAtoms: () => [], name: "${slug}" };\n`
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
            extraAtoms: policyModularityExtension.collectAtoms(root, []),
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
            extraAtoms: policyModularityExtension.collectAtoms(root, []),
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
