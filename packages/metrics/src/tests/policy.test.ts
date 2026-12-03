/**
 * Property-based tests for Lion's declarative repo architecture & release policy gate.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { scaledTestTimeoutMs } from "../../../../vitest.shared.ts";
import { load } from "../lion.ts";
import { checkCompositeVitestTsconfig } from "../policy/composite-vitest-tsconfig.ts";
import {
  discoverPolicyExtensionFiles,
  isPolicyExtensionSpec,
  POLICY_EXTENSIONS,
} from "../policy/extensions.ts";
import {
  hasExportedPolicyExtensionSpec,
  isValidLionBeginProgram,
} from "../policy/policy-modularity.ts";
import { findUnscaledTestTimeouts } from "../policy/unscaled-test-timeout.ts";
import {
  collectFrictionLedgerFiles,
  collectManifestDuplicateKeys,
  collectPolicyProgramFiles,
  collectRepoFacts,
  collectWorkspaceRuntimeImports,
  countFrictionSurfaces,
  diffRepoPolicy,
  evaluateRepoPolicy,
  extractModuleImports,
  extractPolicyHints,
  extractPolicyViolationKinds,
  type FrictionLessonFact,
  findDuplicateJsonKeys,
  findRawTestTimeouts,
  formatPolicyHint,
  loadPolicyProgram,
  mergeFrictionLessonSources,
  mergePolicyPrograms,
  parseGitattributesDrivers,
  parseGitattributesMergeDrivers,
  parseGitattributesMerges,
  parseJsonWithTrailingCommas,
  type RepoFacts,
  readPolicyThresholds,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const SEMVER_RANGE_RE = /^\^[0-9]\.[0-9]\.[0-9]$/;
const identSchema = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/)
);
const identArb = Arbitrary.schema(identSchema);
const ioTargetArb = Arbitrary.schema(
  Schema.Literals(["node:fs", "node:http", "bun:sqlite", "fs", "child_process"])
);
const layerPairArb = Arbitrary.schema(
  Schema.Literals([
    "evaluation->analysis",
    "logic->analysis",
    "numbers->logic",
    "types->evaluation",
  ])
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

        const facts: RepoFacts = {
          arityEntries: [],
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
        };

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
      stale: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
      ),
      extraLive: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
      ),
    },
    ({ stale, extraLive }) =>
      Effect.gen(function* () {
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
        expect(mutationStaleCeiling).toBeGreaterThan(0);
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

  it.prop(
    "parseJsonWithTrailingCommas strips trailing commas outside strings without altering string payloads",
    {
      key: identArb,
      tricky: Arbitrary.schema(
        Schema.Literals([
          "^1.0.0, }",
          "a, ]",
          'quoted \\"val\\", }',
          "workspace:*",
          "catalog:",
        ])
      ),
      version: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SEMVER_RANGE_RE))
      ),
    },
    ({ key, tricky, version }) => {
      const expected = {
        arr: [tricky, version],
        workspaces: {
          "": { dependencies: { [key]: version } },
          [`packages/${key}`]: { devDependencies: { dep: tricky } },
        },
      };
      const withTrailing = `{
        "arr": [${JSON.stringify(tricky)}, ${JSON.stringify(version)},],
        "workspaces": {
          "": { "dependencies": { ${JSON.stringify(key)}: ${JSON.stringify(version)}, }, },
          ${JSON.stringify(`packages/${key}`)}: { "devDependencies": { "dep": ${JSON.stringify(tricky)}, }, },
        },
      }`;
      expect(parseJsonWithTrailingCommas(withTrailing)).toEqual(expected);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "catches missing, stale, and mismatched bun.lock workspace dependencies with kernel-verified why proofs",
    {
      mode: Arbitrary.schema(
        Schema.Literals(["match", "missing", "stale", "mismatch"])
      ),
      pkgName: identArb,
      section: Arbitrary.schema(
        Schema.Literals([
          "dependencies",
          "devDependencies",
          "peerDependencies",
          "optionalDependencies",
        ])
      ),
      wsName: identArb,
    },
    ({ mode, pkgName, section, wsName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const dir = `packages/${wsName}`;
        const declared =
          mode === "stale"
            ? []
            : [{ dir, pkg: pkgName, range: "^1.0.0", section }];
        const locked =
          mode === "missing"
            ? []
            : [
                {
                  dir,
                  pkg: pkgName,
                  range: mode === "mismatch" ? "^2.0.0" : "^1.0.0",
                  section,
                },
              ];
        const facts: RepoFacts = {
          ...emptyFacts(),
          lockfileWorkspaceDeps: locked,
          workspaceDeclaredDeps: declared,
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "lockfile-workspace-drift" && v.subject === dir
        );
        if (mode === "match") {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        } else {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "validates friction_lesson source/status and ensures promoted gates exist with kernel-verified why proofs",
    {
      gateBacked: Schema.Boolean,
      id: identArb,
      source: Arbitrary.schema(Schema.Literals(["human", "agent", "unknown"])),
      status: Arbitrary.schema(
        Schema.Literals(["open", "promoted", "wontfix", "archived"])
      ),
    },
    ({ gateBacked, id, source, status }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const gateRef = `policy:${id}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          frictionLessons: [
            {
              category: "review",
              gateRef,
              id,
              source,
              status,
              surface: "AGENTS.md",
            },
          ],
          verifiedGates: gateBacked ? [gateRef] : [],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const validSource = source === "human" || source === "agent";
        const validStatus =
          status === "open" || status === "promoted" || status === "wontfix";
        const invalidHit = report.violations.find(
          (v) => v.kind === "invalid-friction-lesson" && v.subject === id
        );
        const unbackedHit = report.violations.find(
          (v) => v.kind === "unbacked-friction-gate" && v.subject === id
        );
        if (validSource && validStatus) {
          expect(invalidHit).toBeUndefined();
        } else {
          expect(invalidHit).toBeDefined();
          expect(invalidHit?.proofValid).toBe(true);
        }
        if (status === "promoted" && !gateBacked) {
          expect(unbackedHit).toBeDefined();
          expect(unbackedHit?.proofValid).toBe(true);
        } else {
          expect(unbackedHit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 25 } }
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

  it.prop(
    "formatPolicyHint emits actionable copy-paste snippets for unread-message-rule, unbacked-friction-gate, and guarantee-limit-drift",
    {
      detail: identArb,
      msg: Arbitrary.schema(
        Schema.Literals([
          "Corrupt Prolly block: hash mismatch",
          'db/search expects a "relation" name',
          "Expected a number",
        ])
      ),
    },
    ({ detail, msg }) => {
      const msgHint = formatPolicyHint({
        detail: "packages/metrics/src/message-rules.json",
        kind: "unread-message-rule",
        subject: msg,
      });
      expect(msgHint).toBeDefined();
      expect(msgHint).toContain(JSON.stringify(msg));
      expect(msgHint).toContain("packages/metrics/src/message-rules.json");

      const frictionHint = formatPolicyHint({
        detail: `probe:${detail}`,
        kind: "unbacked-friction-gate",
        subject: detail,
      });
      expect(frictionHint).toContain(`probe:${detail}`);

      const duplicateHint = formatPolicyHint({
        detail: "defined in multiple friction ledger files",
        kind: "duplicate-friction-lesson",
        subject: detail,
      });
      expect(duplicateHint).toContain(detail);
      expect(duplicateHint).toContain("policy/friction/*.json");

      const guaranteeHint = formatPolicyHint({
        detail: "100 vs 200",
        kind: "guarantee-limit-drift",
        subject: detail,
      });
      expect(guaranteeHint).toContain(
        "docs-model/pages/reference/guarantees.json"
      );

      const forbiddenIoHint = formatPolicyHint({
        detail,
        kind: "forbidden-io",
        subject: "packages/core/src/x.ts",
      });
      expect(forbiddenIoHint).toContain(detail);
      expect(forbiddenIoHint).toContain("packages/core/src/x.ts");

      expect(
        formatPolicyHint({
          detail,
          kind: "unregistered-violation-kind",
          subject: "packages/core/src/x.ts",
        })
      ).toBeUndefined();
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "findDuplicateJsonKeys detects duplicate keys inside any JSON object while ignoring identical keys in sibling objects or string values",
    {
      dupKey: identArb,
      hasDuplicate: Arbitrary.schema(Schema.Boolean),
      otherKey: identArb,
    },
    ({ dupKey, hasDuplicate, otherKey }) => {
      const safeOther = otherKey === dupKey ? `${otherKey}x` : otherKey;
      const body = hasDuplicate
        ? `{"tasks":{"${dupKey}":{"cache":false},"${safeOther}":{"dependsOn":["${dupKey}"]},"${dupKey}":{"cache":true}},"sibling":{"${dupKey}":1}}`
        : `{"tasks":{"${dupKey}":{"cache":false},"${safeOther}":{"dependsOn":["${dupKey}"]}},"sibling":{"${dupKey}":1}}`;
      expect(findDuplicateJsonKeys(body)).toEqual(hasDuplicate ? [dupKey] : []);
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "flags turbo-duplicate-key and turbo-build-hashes-tests violations with kernel-verified why proofs",
    {
      dupKey: identArb,
      excludesTests: Arbitrary.schema(Schema.Boolean),
      hasDup: Arbitrary.schema(Schema.Boolean),
      taskName: Arbitrary.schema(
        Schema.Literals(["build", "@lionlang/site-runtime#build"])
      ),
    },
    ({ dupKey, excludesTests, hasDup, taskName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: RepoFacts = {
          ...emptyFacts(),
          turboBuildTasks: [{ excludesTests, task: taskName }],
          turboDuplicateKeys: hasDup ? [dupKey] : [],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const dupHit = report.violations.find(
          (v) => v.kind === "turbo-duplicate-key" && v.subject === dupKey
        );
        const buildHit = report.violations.find(
          (v) => v.kind === "turbo-build-hashes-tests" && v.subject === taskName
        );
        if (hasDup) {
          expect(dupHit).toBeDefined();
          expect(dupHit?.proofValid).toBe(true);
        } else {
          expect(dupHit).toBeUndefined();
        }
        if (excludesTests) {
          expect(buildHit).toBeUndefined();
        } else {
          expect(buildHit).toBeDefined();
          expect(buildHit?.proofValid).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "collectFrictionLedgerFiles returns optional legacy policy/friction.json followed by sorted policy/friction/*.json files only",
    {
      hasLegacy: Schema.Boolean,
      names: Schema.Array(identSchema).check(Schema.isMaxLength(6)),
    },
    ({ hasLegacy, names }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-friction-ledger-"));
      try {
        mkdirSync(join(root, "policy/friction/nested"), { recursive: true });
        if (hasLegacy) {
          writeFileSync(join(root, "policy/friction.json"), '["begin"]\n');
        }
        const uniqueNames = [...new Set(names)].sort();
        for (const name of uniqueNames) {
          writeFileSync(
            join(root, "policy/friction", `${name}.json`),
            '["begin"]\n'
          );
        }
        writeFileSync(join(root, "policy/friction/README.md"), "# ignored\n");
        writeFileSync(join(root, "policy/friction/notes.txt"), "ignored\n");

        const collected = collectFrictionLedgerFiles(root);
        const expected = [
          ...(hasLegacy ? [join(root, "policy/friction.json")] : []),
          ...uniqueNames.map((name) =>
            join(root, "policy/friction", `${name}.json`)
          ),
        ];
        expect(collected).toEqual(expected);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }

      const liveFiles = collectFrictionLedgerFiles(REPOSITORY);
      expect(liveFiles).toContain(join(REPOSITORY, "policy/friction.json"));
      expect(liveFiles).toContain(
        join(REPOSITORY, "policy/friction/per-file-friction-ledger.json")
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "mergeFrictionLessonSources produces deterministic sorted union, order-invariant for disjoint sources, and reports exact duplicate IDs",
    {
      idsA: Schema.Array(identSchema).check(Schema.isMaxLength(6)),
      idsB: Schema.Array(identSchema).check(Schema.isMaxLength(6)),
    },
    ({ idsA, idsB }) => {
      const makeLesson = (id: string, suffix: string): FrictionLessonFact => ({
        category: "merge",
        gateRef: `probe:${id}`,
        id,
        source: "agent",
        status: "promoted",
        surface: `policy/friction/${suffix}.json`,
      });
      const sourceA = idsA.map((id) => makeLesson(id, "a"));
      const sourceB = idsB.map((id) => makeLesson(id, "b"));

      const merged = mergeFrictionLessonSources([sourceA, sourceB]);
      const counts = new Map<string, number>();
      for (const id of [...idsA, ...idsB]) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const expectedUnique = [...counts.keys()].sort((a, b) =>
        a.localeCompare(b)
      );
      const expectedDuplicates = [...counts.entries()]
        .filter(([, count]) => count > 1)
        .map(([id]) => id)
        .sort();

      expect(merged.lessons.map((lesson) => lesson.id)).toEqual(expectedUnique);
      expect(merged.duplicates).toEqual(expectedDuplicates);

      const disjointA = [...new Set(idsA)].map((id) =>
        makeLesson(`a-${id}`, "a")
      );
      const disjointB = [...new Set(idsB)].map((id) =>
        makeLesson(`b-${id}`, "b")
      );
      expect(mergeFrictionLessonSources([disjointA, disjointB])).toEqual(
        mergeFrictionLessonSources([disjointB, disjointA])
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "flags duplicate-friction-lesson with kernel-verified why proofs when an ID appears in multiple ledger files",
    {
      duplicated: Schema.Boolean,
      id: identArb,
    },
    ({ duplicated, id }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: RepoFacts = {
          ...emptyFacts(),
          duplicateFrictionLessons: duplicated ? [id] : [],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "duplicate-friction-lesson" && v.subject === id
        );
        if (duplicated) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces frozen legacy policy/friction.json ceiling (legacy-friction-append) and actionable hints",
    {
      count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 55 })),
    },
    ({ count }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          legacyFrictionCount: count,
        });
        const hit = report.violations.find(
          (v) => v.kind === "legacy-friction-append"
        );
        if (count > 46) {
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain(
              "policy/friction/<topic>.json"
            );
          }
        } else {
          expect(hit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces friction-symptom-cluster ceilings per surface with kernel-verified why proofs",
    {
      count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
      isPlanSurface: Schema.Boolean,
      surfaceName: identArb,
    },
    ({ count, isPlanSurface, surfaceName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const surface = isPlanSurface
          ? "packages/history/src/plan.ts"
          : `packages/metrics/src/${surfaceName}.ts`;
        const lessons: FrictionLessonFact[] = Array.from(
          { length: count },
          (_, i) => ({
            category: "metrics",
            gateRef: `probe:g-${i}`,
            id: `l-${i}`,
            source: "agent",
            status: "open",
            surface,
          })
        );
        const counts = countFrictionSurfaces(lessons);
        expect(counts).toEqual([{ count, surface }]);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          frictionSurfaceCounts: counts,
        });
        const hit = report.violations.find(
          (v) => v.kind === "friction-symptom-cluster" && v.subject === surface
        );
        const ceiling = isPlanSurface ? 4 : 3;
        if (count > ceiling) {
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("root-cause class");
          }
        } else {
          expect(hit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces missing-gitattributes-driver and reach-isolation-violation with verified proofs",
    {
      hasDriver: Schema.Boolean,
      hasReachLeak: Schema.Boolean,
      name: identArb,
    },
    ({ hasDriver, hasReachLeak, name }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const pattern = `docs/${name}.html`;
        const gitattrText = hasDriver
          ? `# comment\n${pattern} merge=lion-generated\n`
          : "# empty\n";
        const parsed = parseGitattributesDrivers(gitattrText);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          gitattributesDrivers: parsed,
          manifestArtifacts: [{ driver: "lion-generated", pattern }],
          reachIsolationViolations: hasReachLeak
            ? [
                {
                  reached: `packages/metrics/src/${name}.ts`,
                  test: "packages/core/src/tests/sample.test.ts",
                },
              ]
            : [],
        });
        const driverHit = report.violations.find(
          (v) =>
            v.kind === "missing-gitattributes-driver" && v.subject === pattern
        );
        const reachHit = report.violations.find(
          (v) => v.kind === "reach-isolation-violation"
        );
        expect(driverHit !== undefined).toBe(!hasDriver);
        if (driverHit !== undefined) {
          expect(driverHit.proofValid).toBe(true);
          expect(formatPolicyHint(driverHit)).toContain(".gitattributes");
        }
        expect(reachHit !== undefined).toBe(hasReachLeak);
        if (reachHit !== undefined) {
          expect(reachHit.proofValid).toBe(true);
          expect(formatPolicyHint(reachHit)).toContain("affected --map --only");
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "flags module-import-cycle with kernel-checked why proofs iff runtimeImports form a cycle",
    {
      cyclic: Schema.Boolean,
      modA: identArb,
      modB: identArb,
      modC: identArb,
    },
    ({ cyclic, modA, modB, modC }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const a = `packages/metrics/src/${modA}_a.ts`;
        const b = `packages/metrics/src/${modB}_b.ts`;
        const c = `packages/metrics/src/${modC}_c.ts`;
        const runtimeImports = [
          { from: a, to: b },
          { from: b, to: c },
          ...(cyclic ? [{ from: c, to: a }] : []),
        ];
        const facts: RepoFacts = {
          ...emptyFacts(),
          runtimeImports,
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hits = report.violations.filter(
          (v) => v.kind === "module-import-cycle"
        );
        if (cyclic) {
          expect(report.ok).toBe(false);
          expect(hits.map((h) => h.subject).sort()).toEqual([a, b, c].sort());
          expect(hits.every((h) => h.proofValid)).toBe(true);
        } else {
          expect(hits).toEqual([]);
          expect(report.ok).toBe(true);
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

  it.effect.prop(
    "enforces missing-vitest-project-config and chained-vitest-test-script across all workspace packages with kernel-verified why proofs",
    {
      allowlisted: Schema.Boolean,
      chainedPostVitest: Schema.Boolean,
      hasTests: Schema.Boolean,
      hasVitestConfig: Schema.Boolean,
      suffix: identArb,
    },
    ({ allowlisted, chainedPostVitest, hasTests, hasVitestConfig, suffix }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const pkg = allowlisted
          ? "@lionlang/history"
          : `@lionlang/pkg-${suffix}`;
        const dir = allowlisted ? "packages/history" : `packages/${suffix}`;
        const testScript = chainedPostVitest
          ? "vitest run && bun run extra-check.ts"
          : "vitest run";
        const facts: RepoFacts = {
          ...emptyFacts(),
          workspaceTestConfigs: [
            { dir, hasTests, hasVitestConfig, pkg, testScript },
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const missingHit = report.violations.find(
          (v) => v.kind === "missing-vitest-project-config" && v.subject === pkg
        );
        const chainedHit = report.violations.find(
          (v) => v.kind === "chained-vitest-test-script" && v.subject === pkg
        );

        if (hasTests && !hasVitestConfig) {
          expect(missingHit).toBeDefined();
          expect(missingHit?.proofValid).toBe(true);
          expect(
            formatPolicyHint({
              detail: missingHit?.detail ?? "",
              kind: "missing-vitest-project-config",
              subject: pkg,
            })
          ).toContain("vitest.config.ts");
        } else {
          expect(missingHit).toBeUndefined();
        }

        if (chainedPostVitest && !allowlisted) {
          expect(chainedHit).toBeDefined();
          expect(chainedHit?.proofValid).toBe(true);
          expect(
            formatPolicyHint({
              detail: chainedHit?.detail ?? "",
              kind: "chained-vitest-test-script",
              subject: pkg,
            })
          ).toContain("vitest run");
        } else {
          expect(chainedHit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "collectWorkspaceRuntimeImports discovers cycles across arbitrary non-core packages and top-level CLI scripts",
    {
      cyclic: Schema.Boolean,
      pkgName: identArb,
    },
    ({ cyclic, pkgName }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-ws-cycles-"));
        try {
          const pkg = `ws${pkgName}`;
          mkdirSync(join(root, "packages", pkg, "src"), { recursive: true });
          writeFileSync(
            join(root, "packages", pkg, "cli.ts"),
            'import { a } from "./src/a.js";\nexport const run = () => a;\n'
          );
          writeFileSync(
            join(root, "packages", pkg, "src", "a.ts"),
            'import "./b";\nexport const a = 1;\n'
          );
          writeFileSync(
            join(root, "packages", pkg, "src", "b.ts"),
            cyclic
              ? 'import { run } from "../cli";\nexport const b = run;\n'
              : "export const b = 2;\n"
          );
          const runtimeImports = collectWorkspaceRuntimeImports(root);
          expect(runtimeImports.length).toBe(cyclic ? 3 : 2);
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            runtimeImports,
          });
          const hits = report.violations.filter(
            (v) => v.kind === "module-import-cycle"
          );
          if (cyclic) {
            expect(report.ok).toBe(false);
            expect(hits.map((h) => h.subject).sort()).toEqual(
              [
                `packages/${pkg}/cli.ts`,
                `packages/${pkg}/src/a.ts`,
                `packages/${pkg}/src/b.ts`,
              ].sort()
            );
            expect(hits.every((h) => h.proofValid)).toBe(true);
          } else {
            expect(hits).toEqual([]);
            expect(report.ok).toBe(true);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 12 } }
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
    "detects composite-tsconfig-missing-vitest-shared via modular policy/invariants and PolicyExtension with kernel-verified why proofs",
    {
      composite: Schema.Boolean,
      excludesVitest: Schema.Boolean,
      importsShared: Schema.Boolean,
      includesShared: Schema.Boolean,
      suffix: identArb,
    },
    ({ composite, excludesVitest, importsShared, includesShared, suffix }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-composite-vitest-"));
        let missing = false;
        try {
          writeFileSync(
            join(root, "vitest.config.ts"),
            importsShared
              ? 'import { sharedVitestTestConfig } from "../../vitest.shared.ts";\nexport default { test: sharedVitestTestConfig() };\n'
              : "export default { test: {} };\n"
          );
          writeFileSync(
            join(root, "tsconfig.json"),
            JSON.stringify({
              compilerOptions: { composite },
              ...(excludesVitest ? { exclude: ["vitest.config.ts"] } : {}),
              include: includesShared
                ? ["src", "*.config.ts", "../../vitest.shared.ts"]
                : ["src", "*.config.ts"],
            })
          );
          missing = checkCompositeVitestTsconfig(root);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }

        const expectedMissing =
          importsShared && composite && !excludesVitest && !includesShared;
        expect(missing).toBe(expectedMissing);

        const lion = yield* load(join(REPOSITORY, CORE));
        const pkg = `@lionlang/pkg-${suffix}`;
        const dir = `packages/${suffix}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: [
            [
              "workspace_vitest_tsconfig",
              ["quote", pkg],
              ["quote", dir],
              missing,
            ],
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) =>
            v.kind === "composite-tsconfig-missing-vitest-shared" &&
            v.subject === pkg
        );
        if (expectedMissing) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
          expect(
            formatPolicyHint({
              detail: hit?.detail ?? "",
              kind: "composite-tsconfig-missing-vitest-shared",
              subject: pkg,
            })
          ).toContain("../../vitest.shared.ts");
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "enforces unregistered-semantic-union-driver and raw-git-union-merge with kernel-verified why proofs and parses .gitattributes cleanly",
    {
      driver: Arbitrary.schema(
        Schema.Literals(["lion-generated", "union", "missing"])
      ),
      id: identArb,
      suffix: identArb,
    },
    ({ driver, id, suffix }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const pattern = `data/${suffix}.json`;
        const attrsText = [
          "# comment line",
          driver === "missing" ? "" : `${pattern} merge=${driver}`,
          "other.md text",
        ].join("\n");
        const parsed = parseGitattributesMerges(attrsText);
        if (driver === "missing") {
          expect(parsed).toEqual([]);
        } else {
          expect(parsed).toEqual([{ driver, pattern }]);
        }

        const facts: RepoFacts = {
          ...emptyFacts(),
          gitattributeMerges: parsed,
          semanticUnionPatterns: [{ id, pattern }],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const unregisteredHit = report.violations.find(
          (v) =>
            v.kind === "unregistered-semantic-union-driver" &&
            v.subject === pattern
        );
        const rawUnionHit = report.violations.find(
          (v) => v.kind === "raw-git-union-merge" && v.subject === pattern
        );

        if (driver === "lion-generated") {
          expect(unregisteredHit).toBeUndefined();
        } else {
          expect(unregisteredHit).toBeDefined();
          expect(unregisteredHit?.proofValid).toBe(true);
          expect(
            formatPolicyHint({
              detail: unregisteredHit?.detail ?? "",
              kind: "unregistered-semantic-union-driver",
              subject: pattern,
            })
          ).toContain("merge=lion-generated");
        }

        if (driver === "union") {
          expect(rawUnionHit).toBeDefined();
          expect(rawUnionHit?.proofValid).toBe(true);
          expect(
            formatPolicyHint({
              detail: rawUnionHit?.detail ?? "",
              kind: "raw-git-union-merge",
              subject: pattern,
            })
          ).toContain("SEMANTIC_UNION_MERGERS");
        } else {
          expect(rawUnionHit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "enforces declarative policy_hint completeness via missing-policy-hint with kernel-verified why proofs and renders placeholders generically",
    {
      detail: identArb,
      hasHint: Schema.Boolean,
      kindSuffix: identArb,
      subject: identArb,
    },
    ({ detail, hasHint, kindSuffix, subject }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const customKind = `custom-rule-${kindSuffix}`;
        const syntheticProgram = [
          ...(policyProgram as readonly unknown[]),
          [
            "rule",
            ["policy_violation", customKind, "?p", "synthetic"],
            ["duplicate_friction_lesson", "?p"],
          ],
          ...(hasHint
            ? [
                [
                  "fact",
                  [
                    "policy_hint",
                    customKind,
                    "fix {subject} ({detail}) via {subject_json}",
                  ],
                ],
              ]
            : []),
        ];
        const report = yield* evaluateRepoPolicy(
          lion,
          syntheticProgram,
          emptyFacts()
        );
        const hit = report.violations.find(
          (v) => v.kind === "missing-policy-hint" && v.subject === customKind
        );
        const hints = extractPolicyHints(syntheticProgram);
        if (hasHint) {
          expect(hit).toBeUndefined();
          expect(
            formatPolicyHint({ detail, kind: customKind, subject }, hints)
          ).toBe(`fix ${subject} (${detail}) via ${JSON.stringify(subject)}`);
        } else {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit, hints)).toContain(customKind);
          }
        }

        const liveKinds = extractPolicyViolationKinds(policyProgram);
        const liveHints = extractPolicyHints(policyProgram);
        expect(liveKinds.length).toBeGreaterThanOrEqual(35);
        for (const kind of liveKinds) {
          expect(liveHints.has(kind), kind).toBe(true);
        }
      }),
    { arbitrary: { runs: 15 } }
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

  it.prop(
    "extractModuleImports parses TypeScript AST imports accurately without regex cross-line bleed, comment/template false positives, or type-only misclassification",
    {
      modA: identArb,
      modB: identArb,
      modC: identArb,
      modD: identArb,
    },
    ({ modA, modB, modC, modD }) => {
      const source = [
        'import { existsSync } from "node:fs";',
        `import type { OnlyType } from "./${modA}.ts";`,
        `import { type InlineTypeA, type InlineTypeB } from "./${modB}-types.ts";`,
        `import { type MixedType, realValue } from "./${modC}-mixed.ts";`,
        `import "./${modD}-side.ts";`,
        `export type { ExportedType } from "./${modA}-exp-type.ts";`,
        `export { type InlineExpType } from "./${modB}-exp-inline.ts";`,
        `export { realValue as reexported } from "./${modC}-exp-val.ts";`,
        `/* import { fromComment } from "./fake-block-comment.ts"; */`,
        `// import { fromLineComment } from "./fake-line-comment.ts";`,
        'const tpl = `import { fromTemplate } from "./fake-template.ts";`;',
      ].join("\n");

      const extracted = extractModuleImports(source, "sample.ts");
      const bySpec = new Map(
        extracted.map((imp) => [imp.specifier, imp.isTypeOnly])
      );

      expect(bySpec.get("node:fs")).toBe(false);
      expect(bySpec.get(`./${modA}.ts`)).toBe(true);
      expect(bySpec.get(`./${modB}-types.ts`)).toBe(true);
      expect(bySpec.get(`./${modC}-mixed.ts`)).toBe(false);
      expect(bySpec.get(`./${modD}-side.ts`)).toBe(false);
      expect(bySpec.get(`./${modA}-exp-type.ts`)).toBe(true);
      expect(bySpec.get(`./${modB}-exp-inline.ts`)).toBe(true);
      expect(bySpec.get(`./${modC}-exp-val.ts`)).toBe(false);

      expect(bySpec.has("./fake-block-comment.ts")).toBe(false);
      expect(bySpec.has("./fake-line-comment.ts")).toBe(false);
      expect(bySpec.has("./fake-template.ts")).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "flags unregistered-semantic-merge-target with kernel-verified why proofs iff a semantic merge pattern lacks merge=lion-generated in .gitattributes",
    {
      driver: Arbitrary.schema(
        Schema.Literals(["lion-generated", "union", "missing"])
      ),
      slug: identArb,
    },
    ({ driver, slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const pattern = `policy/${slug}.json`;
        const parsed = parseGitattributesMergeDrivers(
          driver === "missing" ? "# comment\n" : `${pattern} merge=${driver}\n`
        );
        const facts: RepoFacts = {
          ...emptyFacts(),
          gitattributesMergeDrivers: parsed,
          semanticMergeTargets: [pattern],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) =>
            v.kind === "unregistered-semantic-merge-target" &&
            v.subject === pattern
        );
        if (driver === "lion-generated") {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        } else {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain(
              `${pattern} merge=lion-generated`
            );
          }
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "scaledTestTimeoutMs stays exact on idle untraced hosts and scales monotonically with host load and LION_TRACE_TIMEOUT_SCALE",
    {
      baseMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 300_000 }))
      ),
      cpuCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }))
      ),
      extraLoad: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
      ),
      traceScale: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 }))
      ),
    },
    ({ baseMs, cpuCount, extraLoad, traceScale }) => {
      const idle = scaledTestTimeoutMs(baseMs, cpuCount * 0.5, cpuCount, {});
      expect(idle).toBe(baseMs);
      const loaded = scaledTestTimeoutMs(
        baseMs,
        cpuCount * (1 + extraLoad * 0.5),
        cpuCount,
        {}
      );
      expect(loaded).toBeGreaterThanOrEqual(idle);
      const traced = scaledTestTimeoutMs(baseMs, cpuCount * 0.5, cpuCount, {
        LION_TRACE_TIMEOUT_SCALE: String(traceScale),
      });
      expect(traced).toBe(baseMs * traceScale);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "flags unscaled-test-timeout via modular AST PolicyExtension with kernel-verified why proofs while allowing scaled helpers, tiny sub-second timeouts, and non-Vitest APIs",
    {
      callForm: Arbitrary.schema(
        Schema.Literals(["it-inline", "it-prop-const", "beforeAll-positional"])
      ),
      rawMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 300_000 }))
      ),
      slug: identArb,
      tinyMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 }))
      ),
      useScaled: Schema.Boolean,
    },
    ({ callForm, rawMs, slug, tinyMs, useScaled }) =>
      Effect.gen(function* () {
        const timeoutExpr = useScaled
          ? `scaledTestTimeoutMs(${rawMs})`
          : String(rawMs);
        let snippet: string;
        if (callForm === "it-inline") {
          snippet = `it("case", () => {}, { timeout: ${timeoutExpr} });`;
        } else if (callForm === "it-prop-const") {
          snippet = `const OPTIONS = { arbitrary: { runs: 10 }, timeout: ${timeoutExpr} };\nit.prop("case", {}, () => {}, OPTIONS);`;
        } else {
          snippet = `beforeAll(() => {}, ${timeoutExpr});`;
        }
        const source = [
          `await page.waitForFunction("true", undefined, { timeout: ${rawMs} });`,
          `spawnSync("echo", ["hi"], { timeout: ${rawMs} });`,
          `it("tiny", () => {}, { timeout: ${tinyMs} });`,
          snippet,
        ].join("\n");

        const findings = findUnscaledTestTimeouts(source, `${slug}.test.ts`);
        if (useScaled) {
          expect(findings).toHaveLength(0);
        } else {
          expect(findings).toHaveLength(1);
          expect(findings[0]?.ms).toBe(rawMs);
        }

        const lion = yield* load(join(REPOSITORY, CORE));
        const relPath = `packages/${slug}/src/tests/${slug}.test.ts`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: findings.map((hit) => [
            "unscaled_test_timeout",
            ["quote", relPath],
            ["quote", `line ${hit.line}: ${hit.snippet}`],
          ]),
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "unscaled-test-timeout" && v.subject === relPath
        );
        if (useScaled) {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        } else {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("scaledTestTimeoutMs");
          }
        }
      }),
    { arbitrary: { runs: 20 } }
  );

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
});
