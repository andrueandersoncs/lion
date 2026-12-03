/**
 * Property-based tests for workspace dependency, Turbo, Vitest config, AST
 * import cycle, merge-driver, and policy-hint invariants.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectWorkspaceRuntimeImports,
  evaluateRepoPolicy,
  extractModuleImports,
  extractPolicyHints,
  extractPolicyViolationKinds,
  findDuplicateJsonKeys,
  formatPolicyHint,
  parseGitattributesMergeDrivers,
  parseGitattributesMerges,
  parseJsonWithTrailingCommas,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const SEMVER_RANGE_RE = /^\^[0-9]\.[0-9]\.[0-9]$/;

describe("declarative Lion workspace & tooling policy guards", () => {
  it.prop(
    "parseJsonWithTrailingCommas strips trailing commas outside strings without altering string payloads",
    {
      key: identArb,
      tricky: Arbitrary.schema(
        Schema.Literals([
          "^1.0.0, }",
          "a, ]",
          'quoted \\"val\\", }',
          'odd "quote, }',
          'backslash \\\\", ]',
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
});
