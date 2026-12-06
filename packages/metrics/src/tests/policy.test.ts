/**
 * Property-based tests for Lion's core declarative repo architecture & release
 * policy gate. Domain-specific workspace, friction/reach, and per-extension
 * policy tests live in dedicated `policy-*.test.ts` suites.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectManifestDuplicateKeys,
  collectPolicyProgramFiles,
  collectRepoFacts,
  diffRepoPolicy,
  evaluateRepoPolicy,
  findRawTestTimeouts,
  formatPolicyHint,
  loadPolicyProgram,
  mergePolicyPrograms,
  type RepoFacts,
  readPolicyThresholds,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  identArb,
  identSchema,
  ioTargetArb,
  layerPairArb,
  policyProgram,
} from "./policy-test-helpers.ts";

describe("declarative Lion repo policy gate", () => {
  it.effect("passes on the live Lion monorepo with zero violations", () =>
    Effect.gen(function* () {
      const lion = yield* load(join(REPOSITORY, CORE));
      const facts = collectRepoFacts(REPOSITORY, lion);
      const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
      expect(report.factCount).toBeGreaterThan(100);
      expect(report.violations).toEqual([]);
      expect(report.ok).toBe(true);
    })
  );

  it.effect.prop(
    "detects forbidden host I/O imports in non-test @lionlang/core files with valid why proofs",
    { modName: identArb, target: ioTargetArb },
    ({ modName, target }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const path = `packages/core/src/logic/${modName}.ts`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          fileImports: [{ path, target, targetLayer: "external" }],
          sourceFiles: [
            {
              isTest: false,
              layer: "logic",
              path,
              pkg: "@lionlang/core",
            },
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);
        const hit = report.violations.find(
          (v) => v.kind === "forbidden-io" && v.subject === path
        );
        expect(hit).toBeDefined();
        expect(hit?.detail).toBe(target);
        expect(hit?.proofValid).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "allows host I/O imports inside @lionlang/core test files",
    { modName: identArb, target: ioTargetArb },
    ({ modName, target }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const path = `packages/core/src/logic/tests/${modName}.test.ts`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          fileImports: [{ path, target, targetLayer: "external" }],
          sourceFiles: [
            {
              isTest: true,
              layer: "logic",
              path,
              pkg: "@lionlang/core",
            },
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "catches layer violations, version drift, package cycles, and export/arity gaps with valid why proofs",
    { layerPair: layerPairArb, name: identArb },
    ({ layerPair, name }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const [fromLayer, toLayer] = layerPair.split("->") as [string, string];
        const path = `packages/core/src/${fromLayer}/${name}.ts`;
        const pkgA = `@lionlang/${name}a`;
        const pkgB = `@lionlang/${name}b`;

        const facts: RepoFacts = emptyFacts({
          coreExports: [`./logic/stale_${name}`],
          coreModules: [`./logic/missing_${name}`],
          fileImports: [
            { path, target: `@/${toLayer}/foo`, targetLayer: toLayer },
          ],
          sourceFiles: [
            {
              isTest: false,
              layer: fromLayer,
              path,
              pkg: "@lionlang/core",
            },
          ],
          stdlibFns: [`custom/${name}`],
          versionSources: [
            { pkg: pkgA, source: "a/package.json", version: "1.0.0" },
            { pkg: pkgA, source: "b/index.ts", version: "1.0.1" },
          ],
          workspaceDeps: [
            [pkgA, pkgB],
            [pkgB, pkgA],
          ],
          workspacePkgs: [
            ...emptyFacts().workspacePkgs,
            {
              dir: `packages/${name}a`,
              isPublic: false,
              name: pkgA,
              version: "1.0.0",
            },
            {
              dir: `packages/${name}b`,
              isPublic: false,
              name: pkgB,
              version: "1.0.0",
            },
          ],
        });

        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);
        const kinds = new Set(report.violations.map((v) => v.kind));
        expect(kinds.has("layer-violation")).toBe(true);
        expect(kinds.has("version-drift")).toBe(true);
        expect(kinds.has("package-dep-cycle")).toBe(true);
        expect(kinds.has("missing-core-export")).toBe(true);
        expect(kinds.has("stale-core-export")).toBe(true);
        expect(kinds.has("missing-stdlib-arity")).toBe(true);
        for (const v of report.violations) {
          expect(v.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "computes new and resolved violations via assuming + was two-state diff",
    { modName: identArb },
    ({ modName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const clean = emptyFacts();
        const broken: RepoFacts = {
          ...clean,
          coreModules: [`./logic/${modName}`],
        };

        const introduced = yield* diffRepoPolicy(
          lion,
          policyProgram,
          clean,
          broken
        );
        expect(introduced.newViolations.length).toBe(1);
        expect(introduced.newViolations[0]?.kind).toBe("missing-core-export");
        expect(introduced.resolvedViolations.length).toBe(0);

        const fixed = yield* diffRepoPolicy(lion, policyProgram, broken, clean);
        expect(fixed.newViolations.length).toBe(0);
        expect(fixed.resolvedViolations.length).toBe(1);
        expect(fixed.resolvedViolations[0]?.kind).toBe("missing-core-export");
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "catches undocumented CLI subcommands, MCP tools, HTTP routes, and release versions with valid why proofs",
    { slug: identArb },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: RepoFacts = {
          ...emptyFacts(),
          cliSubcommands: [slug],
          docCliMentions: [],
          docReleaseGuides: [],
          httpRoutes: [`/v1/${slug}`],
          mcpTools: [`lion_${slug}`],
          versionSources: [
            {
              pkg: "@lionlang/core",
              source: "packages/core/package.json",
              version: "9.9.9",
            },
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);
        const kinds = new Set(report.violations.map((v) => v.kind));
        expect(kinds.has("undocumented-cli-subcommand")).toBe(true);
        expect(kinds.has("undocumented-mcp-tool")).toBe(true);
        expect(kinds.has("undocumented-http-route")).toBe(true);
        expect(kinds.has("undocumented-release")).toBe(true);
        for (const v of report.violations) {
          expect(v.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "catches core complexity ceiling breaches and unread error messages with kernel-verified why proofs",
    {
      overBy: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
      ),
      slug: identArb,
    },
    ({ overBy, slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const { complexityCeiling } = readPolicyThresholds(policyProgram);
        const facts: RepoFacts = {
          ...emptyFacts(),
          coreHardestFunctions: [
            {
              cyclomatic: complexityCeiling + overBy,
              fn: `complex_${slug}`,
              path: `packages/core/src/logic/${slug}.ts`,
            },
          ],
          coreMessages: [`Unknown rule violation for ${slug} value.`],
          readMessages: [],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);
        const kinds = new Set(report.violations.map((v) => v.kind));
        expect(kinds.has("core-complexity-ceiling")).toBe(true);
        expect(kinds.has("unread-message-rule")).toBe(true);
        for (const v of report.violations) {
          expect(v.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "catches vacuous spec theorems, invalid tiers, runtimeOnly in verified-kernel, and coverage ratchet drops",
    {
      dropBy: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
      slug: identArb,
    },
    ({ dropBy, slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const { specCoverageFloor } = readPolicyThresholds(policyProgram);
        const facts: RepoFacts = {
          ...emptyFacts(),
          specModules: [
            {
              fnCount: 2,
              path: `specs/${slug}-bad-tier.lion.json`,
              runtimeOnlyCount: 0,
              theoremCount: 1,
              tier: "unknown-tier",
              universalTheoremCount: 1,
              verifiableCount: 2,
            },
            {
              fnCount: 2,
              path: `specs/${slug}-ro-kernel.lion.json`,
              runtimeOnlyCount: 1,
              theoremCount: 0,
              tier: "verified-kernel",
              universalTheoremCount: 0,
              verifiableCount: 1,
            },
          ],
          specTheorems: [
            {
              grounded: false,
              name: `placeholder_${slug}`,
              path: `specs/${slug}-vacuous.lion.json`,
              universal: true,
            },
          ],
          specTotals: {
            groundedTheorems: 100,
            universalTheorems: specCoverageFloor.universalTheorems - dropBy,
            verifiableFns: specCoverageFloor.verifiableFns - dropBy,
            verifiedKernels: specCoverageFloor.verifiedKernels - dropBy,
          },
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);
        const kinds = new Set(report.violations.map((v) => v.kind));
        expect(kinds.has("invalid-spec-tier")).toBe(true);
        expect(kinds.has("verified-kernel-runtime-only")).toBe(true);
        expect(kinds.has("vacuous-spec-theorem")).toBe(true);
        expect(kinds.has("spec-coverage-ratchet")).toBe(true);
        for (const v of report.violations) {
          expect(v.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "enforces the monotonic stale-mutation ceiling with kernel-verified why proofs",
    {
      extraLive: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
      ),
      hasStale: Schema.Boolean,
      positiveStale: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ extraLive, hasStale, positiveStale }) =>
      Effect.gen(function* () {
        const stale = hasStale ? positiveStale : 0;
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: RepoFacts = {
          ...emptyFacts(),
          mutationCatalog: {
            stale,
            total: stale + extraLive,
          },
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "stale-mutation-ratchet"
        );
        const { mutationStaleCeiling } = readPolicyThresholds(policyProgram);
        expect(mutationStaleCeiling).toBe(0);
        if (stale > mutationStaleCeiling) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.subject).toBe("packages/metrics/src/mutations.ts");
          expect(hit?.proofValid).toBe(true);
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "flags auto-recoverable-mutations with kernel-verified why proofs iff autoRecoverable > 0",
    {
      autoRecoverable: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 12 }))
      ),
    },
    ({ autoRecoverable }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: RepoFacts = {
          ...emptyFacts(),
          mutationCatalog: {
            autoRecoverable,
            stale: autoRecoverable,
            total: 200,
          },
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "auto-recoverable-mutations"
        );
        if (autoRecoverable > 0) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain(
              "bun run mutate --reanchor --write"
            );
          }
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "readPolicyThresholds extracts declared ceiling and floor facts from any Lion policy AST",
    {
      complexity: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
      ),
      stale: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
      ),
      theorems: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
      verifiable: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
      ),
      verified: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))
      ),
    },
    ({ complexity, stale, theorems, verifiable, verified }) => {
      const synthetic = [
        "begin",
        [
          "fact",
          ["complexity_ceiling", complexity],
          ["spec_coverage_floor", verified, verifiable, theorems],
          ["mutation_stale_ceiling", stale],
        ],
      ];
      expect(readPolicyThresholds(synthetic)).toEqual({
        complexityCeiling: complexity,
        mutationStaleCeiling: stale,
        specCoverageFloor: {
          universalTheorems: theorems,
          verifiableFns: verifiable,
          verifiedKernels: verified,
        },
      });
    }
  );

  it.effect.prop(
    "flags undocumented-stdlib-fn iff a stdlib_fn is missing from doc_stdlib_entry with a kernel-checked why proof",
    {
      documented: Schema.Boolean,
      fnName: identArb,
    },
    ({ documented, fnName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const fullName = `custom/${fnName}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          arityEntries: [fullName],
          docStdlibEntries: documented ? [fullName] : [],
          stdlibFns: [fullName],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "undocumented-stdlib-fn" && v.subject === fullName
        );
        if (documented) {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        } else {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.detail).toBe(
            "docs-model/pages/reference/standard-library.json"
          );
          expect(hit?.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "collectManifestDuplicateKeys scans root and workspace package.json manifests and manifest-duplicate-key emits kernel-verified why proofs",
    {
      dupKey: identArb,
      hasDup: Schema.Boolean,
      inWorkspace: Schema.Boolean,
      pkgName: identArb,
    },
    ({ dupKey, hasDup, inWorkspace, pkgName }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-manifest-dups-"));
        try {
          const pkgDir = join(root, "packages", pkgName);
          mkdirSync(pkgDir, { recursive: true });
          const cleanJson = JSON.stringify({
            name: `@lionlang/${pkgName}`,
            scripts: { [dupKey]: "echo ok" },
          });
          const dupJson = `{"name":"@lionlang/${pkgName}","scripts":{"${dupKey}":"echo 1","${dupKey}":"echo 2"}}`;
          writeFileSync(
            join(root, "package.json"),
            hasDup && !inWorkspace ? dupJson : cleanJson
          );
          writeFileSync(
            join(pkgDir, "package.json"),
            hasDup && inWorkspace ? dupJson : cleanJson
          );

          const found = collectManifestDuplicateKeys(root);
          const expectedFile = inWorkspace
            ? `packages/${pkgName}/package.json`
            : "package.json";
          expect(found).toEqual(
            hasDup ? [{ file: expectedFile, key: dupKey }] : []
          );

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            manifestDuplicateKeys: found,
          });
          const hit = report.violations.find(
            (v) =>
              v.kind === "manifest-duplicate-key" &&
              v.subject === expectedFile &&
              v.detail === dupKey
          );
          if (hasDup) {
            expect(report.ok).toBe(false);
            expect(hit).toBeDefined();
            expect(hit?.proofValid).toBe(true);
          } else {
            expect(hit).toBeUndefined();
            expect(report.ok).toBe(true);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "collectPolicyProgramFiles and mergePolicyPrograms load policy/repo-invariants.json followed by sorted policy/invariants/*.json only",
    {
      hasLegacy: Schema.Boolean,
      names: Schema.Array(identSchema).check(Schema.isMaxLength(5)),
    },
    ({ hasLegacy, names }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-policy-invariants-"));
      try {
        mkdirSync(join(root, "policy/invariants/nested"), { recursive: true });
        if (hasLegacy) {
          writeFileSync(
            join(root, "policy/repo-invariants.json"),
            JSON.stringify(["begin", ["fact", ["legacy_marker"]]])
          );
        }
        const uniqueNames = [...new Set(names)].sort();
        for (const name of uniqueNames) {
          writeFileSync(
            join(root, "policy/invariants", `${name}.json`),
            JSON.stringify(["begin", ["fact", [`inv_${name}`]]])
          );
        }
        writeFileSync(join(root, "policy/invariants/README.md"), "# ignored\n");

        const collected = collectPolicyProgramFiles(root);
        const expectedFiles = [
          ...(hasLegacy ? [join(root, "policy/repo-invariants.json")] : []),
          ...uniqueNames.map((name) =>
            join(root, "policy/invariants", `${name}.json`)
          ),
        ];
        expect(collected).toEqual(expectedFiles);

        const merged = loadPolicyProgram(root) as unknown[];
        expect(merged[0]).toBe("begin");
        expect(merged.slice(1)).toEqual([
          ...(hasLegacy ? [["fact", ["legacy_marker"]]] : []),
          ...uniqueNames.map((name) => ["fact", [`inv_${name}`]]),
        ]);
        expect(
          mergePolicyPrograms([
            ["begin", ["a"]],
            ["begin", ["b"]],
          ])
        ).toEqual(["begin", ["a"], ["b"]]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }

      const liveFiles = collectPolicyProgramFiles(REPOSITORY);
      expect(liveFiles).toContain(
        join(REPOSITORY, "policy/repo-invariants.json")
      );
      expect(liveFiles).toContain(
        join(REPOSITORY, "policy/invariants/composite-vitest-tsconfig.json")
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "findRawTestTimeouts and raw-test-timeout-override catch raw numeric test timeouts >= 15_000 while ignoring comments, strings, short waits, and scaledVitestTimeout",
    {
      fileStem: identArb,
      inComment: Schema.Boolean,
      pkg: Arbitrary.schema(
        Schema.Literals(["core", "history", "metrics", "cli"])
      ),
      timeoutMs: Arbitrary.schema(
        Schema.Literals([5000, 10_000, 15_000, 30_000, 60_000, 300_000])
      ),
      useHelper: Schema.Boolean,
      useUnderscore: Schema.Boolean,
    },
    ({ fileStem, inComment, pkg, timeoutMs, useHelper, useUnderscore }) =>
      Effect.gen(function* () {
        const lit = useUnderscore
          ? timeoutMs.toLocaleString("en-US").replaceAll(",", "_")
          : String(timeoutMs);
        let snippet: string;
        if (inComment) {
          snippet = `// timeout: ${lit}\nconst s = "timeout: ${lit}";\n`;
        } else if (useHelper) {
          snippet = `it("runs", () => {}, { timeout: scaledVitestTimeout(${lit}) });\n`;
        } else {
          snippet = `it("runs", () => {}, { timeout: ${lit} });\n`;
        }

        const hits = findRawTestTimeouts(snippet);
        const shouldFlag = !(inComment || useHelper) && timeoutMs >= 15_000;
        expect(hits).toEqual(shouldFlag ? [{ line: 1, ms: timeoutMs }] : []);

        const lion = yield* load(join(REPOSITORY, CORE));
        const filePath = `packages/${pkg}/src/tests/${fileStem}.test.ts`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          rawTestTimeouts: hits.map((hit) => ({
            file: filePath,
            line: hit.line,
            ms: hit.ms,
          })),
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const violation = report.violations.find(
          (v) =>
            v.kind === "raw-test-timeout-override" && v.subject === filePath
        );
        if (shouldFlag) {
          expect(report.ok).toBe(false);
          expect(violation).toBeDefined();
          if (violation !== undefined) {
            expect(violation.detail).toContain(String(timeoutMs));
            expect(violation.proofValid).toBe(true);
            expect(formatPolicyHint(violation)).toContain(
              "scaledVitestTimeout"
            );
          }
        } else {
          expect(violation).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
