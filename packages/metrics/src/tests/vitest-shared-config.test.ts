/**
 * Property-based tests for Lion's AST-backed workspace `vitest.config.ts`
 * shared-config policy gate (`policy/invariants/vitest-shared-config.json`).
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  analyzeVitestConfigSource,
  vitestSharedConfigExtension,
} from "../policy/vitest-shared-config.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const pkgSlugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,10}$/))
);

const emptyFacts = (): RepoFacts => ({
  arityEntries: [],
  coreExports: [],
  coreModules: [],
  fileImports: [],
  sourceFiles: [],
  stdlibFns: [],
  versionSources: [],
  workspaceDeps: [],
  workspacePkgs: [
    {
      dir: "packages/core",
      isPublic: true,
      name: "@lionlang/core",
      version: "0.23.0",
    },
  ],
});

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("workspace vitest.config.ts sharedVitestTestConfig AST policy gate", () => {
  it.effect.prop(
    "analyzeVitestConfigSource and vitest-config-missing-shared enforce sharedVitestTestConfig() usage and forbid hardcoded testTimeout/fsModuleCachePath overrides with kernel-verified why proofs",
    {
      applyMode: Arbitrary.schema(
        Schema.Literals(["spread", "direct", "unused", "missing-import"])
      ),
      hardcodeCachePath: Schema.Boolean,
      hardcodeTimeout: Schema.Boolean,
      pkgSlug: pkgSlugArb,
      useAlias: Schema.Boolean,
    },
    ({ applyMode, hardcodeCachePath, hardcodeTimeout, pkgSlug, useAlias }) =>
      Effect.gen(function* () {
        const localName = useAlias ? "sharedCfg" : "sharedVitestTestConfig";
        let importLine: string;
        if (applyMode === "missing-import") {
          importLine =
            '// import { sharedVitestTestConfig } from "../../vitest.shared.ts";';
        } else if (useAlias) {
          importLine = `import { sharedVitestTestConfig as ${localName} } from "../../vitest.shared.ts";`;
        } else {
          importLine =
            'import { sharedVitestTestConfig } from "../../vitest.shared.ts";';
        }

        const overrides: string[] = [];
        if (hardcodeTimeout) {
          overrides.push("testTimeout: 60_000,");
        }
        if (hardcodeCachePath) {
          overrides.push('fsModuleCachePath: "node_modules/.vitest-cache",');
        }

        let testField: string;
        if (applyMode === "direct" && overrides.length === 0) {
          testField = `test: ${localName}(),`;
        } else if (applyMode === "spread" || applyMode === "direct") {
          testField = `test: { ...${localName}(), ${overrides.join(" ")} },`;
        } else {
          testField = `test: { ${overrides.join(" ")} },`;
        }

        const source = [
          'import { defineConfig } from "vitest/config";',
          importLine,
          'const commentHint = "testTimeout: 5000, fsModuleCachePath: false";',
          `export default defineConfig({ ${testField} });`,
        ].join("\n");

        const issues = analyzeVitestConfigSource(
          source,
          `packages/${pkgSlug}/vitest.config.ts`
        );
        const shouldBeClean =
          (applyMode === "spread" || applyMode === "direct") &&
          !hardcodeTimeout &&
          !hardcodeCachePath;
        expect(issues.length === 0).toBe(shouldBeClean);

        const lion = yield* load(join(REPOSITORY, CORE));
        const pkgName = `@lionlang/${pkgSlug}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: issues.map((issue) => [
            "vitest_shared_config_issue",
            ["quote", pkgName],
            ["quote", `packages/${pkgSlug}/vitest.config.ts: ${issue}`],
          ]),
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hits = report.violations.filter(
          (v) =>
            v.kind === "vitest-config-missing-shared" && v.subject === pkgName
        );
        if (shouldBeClean) {
          expect(hits).toEqual([]);
          expect(report.ok).toBe(true);
        } else {
          expect(report.ok).toBe(false);
          expect(hits.length).toBe(issues.length);
          for (const hit of hits) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("sharedVitestTestConfig");
          }
        }

        // Live repo invariant: every workspace vitest.config.ts passes cleanly.
        const liveAtoms = vitestSharedConfigExtension.collectAtoms(REPOSITORY, [
          {
            dir: "packages/core",
            isPublic: true,
            name: "@lionlang/core",
            version: "0.23.0",
          },
          {
            dir: "packages/metrics",
            isPublic: false,
            name: "@lionlang/metrics",
            version: "0.1.0",
          },
          {
            dir: "packages/history",
            isPublic: false,
            name: "@lionlang/history",
            version: "0.1.0",
          },
        ]);
        expect(liveAtoms).toEqual([]);
      }),
    { arbitrary: { runs: 25 } }
  );
});
