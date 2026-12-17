/**
 * Property-based tests for Lion's core declarative repo architecture & release
 * policy gate evaluated directly on the 5-in-1 `@lionlang/core` kernel.
 * Domain-specific policy tests live in dedicated `policy-*.test.ts` suites.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  collectPolicyProgramFiles,
  collectRepoFacts,
  diffRepoPolicy,
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  mergePolicyPrograms,
  type RepoFacts,
} from "../policy.ts";
import { REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  identArb,
  identSchema,
  ioTargetArb,
  layerPairArb,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

describe("declarative Lion repo policy gate", () => {
  it("evaluates the live Lion monorepo with valid WFS proofs, JSON-safe why trees, hints, and zero core/metrics architecture violations", () => {
    const facts = collectRepoFacts(REPOSITORY);
    const report = evaluateRepoPolicy(policyProgram, facts);
    expect(report.factCount).toBeGreaterThan(100);
    expect(violationsOfKind(report, "policy-load-error")).toEqual([]);
    expect(violationsOfKind(report, "policy-fact-error")).toEqual([]);
    expect(violationsOfKind(report, "policy-query-error")).toEqual([]);
    expect(violationsOfKind(report, "missing-policy-hint")).toEqual([]);

    // Every violation must carry a kernel-verified WFS proof, JSON-safe why tree, and actionable hint.
    expect(() => JSON.stringify(report)).not.toThrow();
    for (const v of report.violations) {
      expect(v.proofValid, `invalid WFS proof for ${v.kind}:${v.subject}`).toBe(
        true
      );
      expect(
        formatPolicyHint(v),
        `missing hint for ${v.kind}`
      ).not.toBeUndefined();
    }

    // Core & metrics packages must satisfy every core architecture & hygiene invariant.
    for (const kind of [
      "forbidden-io",
      "core-workspace-import",
      "layer-violation",
      "pure-kernel-boundary",
      "package-dep-cycle",
      "module-import-cycle",
      "missing-core-export",
      "stale-core-export",
      "file-size-budget-exceeded",
      "dead-handwritten-export",
    ]) {
      const hits = report.violations.filter(
        (v) =>
          v.kind === kind &&
          (v.subject.startsWith("packages/core/") ||
            v.subject.startsWith("packages/metrics/") ||
            v.subject === "@lionlang/core" ||
            v.subject === "@lionlang/metrics")
      );
      expect(hits, `unexpected ${kind} violation`).toEqual([]);
    }
  });

  it.prop(
    "detects forbidden host I/O imports in non-test @lionlang/core files with valid WFS proofs",
    { modName: identArb, target: ioTargetArb },
    ({ modName, target }) => {
      const path = `packages/core/src/${modName}.ts`;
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
      const report = evaluateRepoPolicy(policyProgram, facts);
      expect(report.ok).toBe(false);
      const hit = report.violations.find(
        (v) => v.kind === "forbidden-io" && v.subject === path
      );
      expect(hit).toBeDefined();
      expect(hit?.detail).toBe(target);
      expect(hit?.proofValid).toBe(true);
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "allows host I/O imports inside @lionlang/core test files",
    { modName: identArb, target: ioTargetArb },
    ({ modName, target }) => {
      const path = `packages/core/src/tests/${modName}.test.ts`;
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
      const report = evaluateRepoPolicy(policyProgram, facts);
      expect(report.ok).toBe(true);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "catches layer violations, core workspace imports, pure-kernel breaches, version drift, package & module cycles, and export gaps with valid WFS proofs",
    { layerPair: layerPairArb, name: identArb },
    ({ layerPair, name }) => {
      const [fromLayer, toLayer] = layerPair.split("->") as [string, string];
      const path = `packages/core/src/${fromLayer}/${name}.ts`;
      const pkgA = `@lionlang/${name}a`;
      const pkgB = `@lionlang/${name}b`;
      const modA = `packages/metrics/src/${name}a.ts`;
      const modB = `packages/metrics/src/${name}b.ts`;

      const facts: RepoFacts = emptyFacts({
        coreExports: [`./stale_${name}`],
        coreModules: [`./missing_${name}`],
        fileImports: [
          { path, target: `./${toLayer}/foo`, targetLayer: toLayer },
          { path, target: `@lionlang/${name}dep`, targetLayer: "external" },
          {
            path: "packages/core/src/proof-kernel.ts",
            target: "./eval.ts",
            targetLayer: "eval.ts",
          },
        ],
        runtimeImports: [
          { from: modA, to: modB },
          { from: modB, to: modA },
        ],
        sourceFiles: [
          {
            isTest: false,
            layer: fromLayer,
            path,
            pkg: "@lionlang/core",
          },
          {
            isTest: false,
            layer: "proof-kernel.ts",
            path: "packages/core/src/proof-kernel.ts",
            pkg: "@lionlang/core",
          },
        ],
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

      const report = evaluateRepoPolicy(policyProgram, facts);
      expect(report.ok).toBe(false);
      const kinds = new Set(report.violations.map((v) => v.kind));
      expect(kinds.has("layer-violation")).toBe(true);
      expect(kinds.has("core-workspace-import")).toBe(true);
      expect(kinds.has("pure-kernel-boundary")).toBe(true);
      expect(kinds.has("version-drift")).toBe(true);
      expect(kinds.has("package-dep-cycle")).toBe(true);
      expect(kinds.has("module-import-cycle")).toBe(true);
      expect(kinds.has("missing-core-export")).toBe(true);
      expect(kinds.has("stale-core-export")).toBe(true);
      for (const v of report.violations) {
        expect(v.proofValid).toBe(true);
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "computes new and resolved violations via diffRepoPolicy two-state diff",
    { modName: identArb },
    ({ modName }) => {
      const clean = emptyFacts();
      const broken: RepoFacts = {
        ...clean,
        coreModules: [`./${modName}`],
      };

      const introduced = diffRepoPolicy(policyProgram, clean, broken);
      expect(introduced.newViolations.length).toBe(1);
      expect(introduced.newViolations[0]?.kind).toBe("missing-core-export");
      expect(introduced.resolvedViolations.length).toBe(0);

      const fixed = diffRepoPolicy(policyProgram, broken, clean);
      expect(fixed.newViolations.length).toBe(0);
      expect(fixed.resolvedViolations.length).toBe(1);
      expect(fixed.resolvedViolations[0]?.kind).toBe("missing-core-export");
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "catches undocumented CLI subcommands, MCP tools, HTTP routes, release versions, and guarantee drift with valid WFS proofs",
    {
      limitVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10_000, minimum: 1 }))
      ),
      slug: identArb,
    },
    ({ limitVal, slug }) => {
      const facts: RepoFacts = {
        ...emptyFacts(),
        cliSubcommands: [slug],
        codeGuaranteeErrors: [
          { code: `ERR_${slug.toUpperCase()}`, retryable: false, status: 400 },
        ],
        codeGuaranteeLimits: [{ name: `MAX_${slug}`, value: limitVal }],
        docCliMentions: [],
        docGuaranteeErrors: [
          { code: `STALE_${slug.toUpperCase()}`, retryable: true, status: 503 },
        ],
        docGuaranteeLimits: [{ name: `STALE_${slug}`, value: limitVal + 1 }],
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
      const report = evaluateRepoPolicy(policyProgram, facts);
      expect(report.ok).toBe(false);
      const kinds = new Set(report.violations.map((v) => v.kind));
      expect(kinds.has("undocumented-cli-subcommand")).toBe(true);
      expect(kinds.has("undocumented-mcp-tool")).toBe(true);
      expect(kinds.has("undocumented-http-route")).toBe(true);
      expect(kinds.has("undocumented-release")).toBe(true);
      expect(kinds.has("guarantee-limit-drift")).toBe(true);
      expect(kinds.has("stale-guarantee-limit")).toBe(true);
      expect(kinds.has("guarantee-error-drift")).toBe(true);
      expect(kinds.has("stale-guarantee-error")).toBe(true);
      for (const v of report.violations) {
        expect(v.proofValid).toBe(true);
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "catches lockfile workspace dependency drift (missing, stale, range mismatch) and missing policy hints",
    { name: identArb },
    ({ name }) => {
      const facts: RepoFacts = emptyFacts({
        extraAtoms: [["policy_violation_kind", ["quote", `no-hint-${name}`]]],
        lockfileWorkspaceDeps: [
          {
            dir: `packages/${name}`,
            pkg: "stale-pkg",
            range: "^1.0.0",
            section: "dependencies",
          },
          {
            dir: `packages/${name}`,
            pkg: "mismatch-pkg",
            range: "^1.0.0",
            section: "dependencies",
          },
        ],
        workspaceDeclaredDeps: [
          {
            dir: `packages/${name}`,
            pkg: "missing-pkg",
            range: "^2.0.0",
            section: "dependencies",
          },
          {
            dir: `packages/${name}`,
            pkg: "mismatch-pkg",
            range: "^2.0.0",
            section: "dependencies",
          },
        ],
      });
      const report = evaluateRepoPolicy(policyProgram, facts);
      expect(report.ok).toBe(false);
      const lockHits = violationsOfKind(report, "lockfile-workspace-drift");
      expect(lockHits).toHaveLength(3);
      const hintHits = violationsOfKind(report, "missing-policy-hint");
      expect(hintHits.some((v) => v.subject === `no-hint-${name}`)).toBe(true);
      for (const v of report.violations) {
        expect(v.proofValid).toBe(true);
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "collectPolicyProgramFiles and mergePolicyPrograms load policy/repo-invariants.json followed by sorted policy/invariants/*.json only",
    {
      hasMain: Schema.Boolean,
      names: Schema.Array(identSchema).check(Schema.isMaxLength(5)),
    },
    ({ hasMain, names }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-policy-invariants-"));
      try {
        mkdirSync(join(root, "policy/invariants/nested"), { recursive: true });
        if (hasMain) {
          writeFileSync(
            join(root, "policy/repo-invariants.json"),
            JSON.stringify(["begin", ["fact", "main_marker", ["quote", "ok"]]])
          );
        }
        const uniqueNames = [...new Set(names)].sort();
        for (const name of uniqueNames) {
          writeFileSync(
            join(root, "policy/invariants", `${name}.json`),
            JSON.stringify(["begin", ["fact", `inv_${name}`, ["quote", "ok"]]])
          );
        }
        writeFileSync(join(root, "policy/invariants/README.md"), "# ignored\n");

        const collected = collectPolicyProgramFiles(root);
        const expectedFiles = [
          ...(hasMain ? [join(root, "policy/repo-invariants.json")] : []),
          ...uniqueNames.map((name) =>
            join(root, "policy/invariants", `${name}.json`)
          ),
        ];
        expect(collected).toEqual(expectedFiles);

        const merged = loadPolicyProgram(root) as unknown[];
        expect(merged[0]).toBe("begin");
        expect(merged.slice(1)).toEqual([
          ...(hasMain ? [["fact", "main_marker", ["quote", "ok"]]] : []),
          ...uniqueNames.map((name) => [
            "fact",
            `inv_${name}`,
            ["quote", "ok"],
          ]),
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
        join(REPOSITORY, "policy/invariants/agent-hygiene.json")
      );
    },
    { arbitrary: { runs: 25 } }
  );
});
