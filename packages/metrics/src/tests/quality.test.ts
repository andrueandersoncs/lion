/**
 * Property-based and formal-proof tests for the 6-cell literal and conceptual
 * redundancy, consistency, and cohesion measurement suite.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import { load } from "../lion.ts";
import {
  evaluateQualityProgram,
  formatQualityReport,
  type GroundedCoverageInput,
  measureQuality,
} from "../quality.ts";
import {
  analyzeConceptualCorpus,
  analyzeSpecCorpus,
  connectedComponentsCount,
  normalizeSpecExpr,
} from "../quality-analysis.ts";
import {
  clampedModularity,
  componentCohesion,
  consistencyRatio,
  coverageCompletenessGap,
  localityScore,
  partitionResidual,
  redundancyRatio,
  unifiedHealthScore,
} from "../quality-metrics-kernel.ts";
import {
  isCliSubcommandName,
  isFrictionGateVerified,
  isSafeRelativePath,
  quoteFactRows,
} from "../repo-helpers.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { scaledTestTimeout } from "../timeout.ts";
import { between, element } from "./generators.ts";

const ALL_METRIC_IDS = [
  "spec-ast-clone-rate",
  "ts-ast-clone-rate",
  "duplicate-export-name-rate",
  "message-wording-excess-rate",
  "topic-split-redundancy-rate",
  "unextracted-surface-rate",
  "policy-invariant-pass-rate",
  "spec-schema-conformance-rate",
  "history-and-docs-conformance-rate",
  "interop-grid-agreement-rate",
  "stdlib-naming-symmetry-rate",
  "message-and-research-sync-rate",
  "functional-module-cohesion",
  "acyclic-dependency-cohesion",
  "package-modularity-cohesion",
  "topic-locality-cohesion",
  "file-conceptual-purity",
  "namespace-spec-unity",
] as const;

const unitFloat = Arbitrary.map(between(0, 1000), (n) => n / 1000);

describe("quality-metrics-kernel properties", () => {
  it.prop(
    "all ratio, cohesion, locality, and modularity functions stay total and bounded in [0, 1]",
    {
      a: between(-50, 500),
      b: between(-50, 500),
      q: Arbitrary.map(between(-100, 200), (n) => n / 100),
    },
    ({ a, b, q }) => {
      const r = redundancyRatio(a, b);
      const k = consistencyRatio(a, b);
      const h = componentCohesion(a, b);
      const loc = localityScore(a);
      const mod = clampedModularity(q);
      for (const v of [r, k, h, loc, mod]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(loc).toBeGreaterThan(0);
    }
  );

  it.prop(
    "redundancyRatio strictly increases with redundant count and on clone addition",
    {
      extra: between(1, 100),
      r: between(0, 100),
    },
    ({ r, extra }) => {
      const t = r + extra;
      expect(redundancyRatio(r + 1, t)).toBeGreaterThan(redundancyRatio(r, t));
      expect(redundancyRatio(r + 1, t + 1)).toBeGreaterThan(
        redundancyRatio(r, t)
      );
    }
  );

  it.prop(
    "consistencyRatio strictly increases with conforming count",
    {
      extra: between(1, 100),
      k: between(0, 100),
    },
    ({ k, extra }) => {
      const t = k + extra;
      expect(consistencyRatio(k + 1, t)).toBeGreaterThan(
        consistencyRatio(k, t)
      );
    }
  );

  it.prop(
    "componentCohesion strictly decreases as a module splits into more components",
    {
      c1: between(1, 40),
      dc: between(1, 40),
      tail: between(0, 40),
    },
    ({ c1, dc, tail }) => {
      const c2 = c1 + dc;
      const n = c2 + tail;
      expect(componentCohesion(n, c2)).toBeLessThan(componentCohesion(n, c1));
    }
  );

  it.prop(
    "localityScore strictly decreases as a concept scatters across more files",
    {
      ds: between(1, 100),
      s1: between(1, 100),
    },
    ({ s1, ds }) => {
      expect(localityScore(s1 + ds)).toBeLessThan(localityScore(s1));
    }
  );

  it.prop(
    "unifiedHealthScore is strictly Pareto-monotone across all 6 cells",
    {
      cc: unitFloat,
      cl: unitFloat,
      kc: unitFloat,
      kl: unitFloat,
      rc: unitFloat,
      rl: unitFloat,
      which: between(0, 5),
    },
    ({ rl, rc, kl, kc, cl, cc, which }) => {
      const base = unifiedHealthScore(rl, rc, kl, kc, cl, cc);
      expect(base).toBeGreaterThanOrEqual(0);
      expect(base).toBeLessThanOrEqual(1);
      const eps = 0.001;
      if (which === 0 && rl >= eps) {
        expect(
          unifiedHealthScore(rl - eps, rc, kl, kc, cl, cc)
        ).toBeGreaterThan(base);
      } else if (which === 1 && rc >= eps) {
        expect(
          unifiedHealthScore(rl, rc - eps, kl, kc, cl, cc)
        ).toBeGreaterThan(base);
      } else if (which === 2 && kl <= 1 - eps) {
        expect(
          unifiedHealthScore(rl, rc, kl + eps, kc, cl, cc)
        ).toBeGreaterThan(base);
      } else if (which === 3 && kc <= 1 - eps) {
        expect(
          unifiedHealthScore(rl, rc, kl, kc + eps, cl, cc)
        ).toBeGreaterThan(base);
      } else if (which === 4 && cl <= 1 - eps) {
        expect(
          unifiedHealthScore(rl, rc, kl, kc, cl + eps, cc)
        ).toBeGreaterThan(base);
      } else if (which === 5 && cc <= 1 - eps) {
        expect(
          unifiedHealthScore(rl, rc, kl, kc, cl, cc + eps)
        ).toBeGreaterThan(base);
      }
    }
  );

  it.prop(
    "coverageCompletenessGap and partitionResidual equal 0 iff coverage and partitions are exact",
    {
      clean: between(0, 500),
      flagged: between(0, 500),
      missing: between(0, 10),
    },
    ({ clean, flagged, missing }) => {
      const total = clean + flagged;
      expect(partitionResidual(total, clean, flagged)).toBe(0);
      expect(partitionResidual(total + missing + 1, clean, flagged)).toBe(
        missing + 1
      );
      expect(coverageCompletenessGap(6, 6, 11, 11, 10, 10)).toBe(0);
      expect(
        coverageCompletenessGap(6, 6 - Math.min(6, missing), 11, 11, 10, 10)
      ).toBe(Math.min(6, missing));
    }
  );
});

describe("AST normalization and functional cohesion graph properties", () => {
  it.prop(
    "alpha-renaming parameter names leaves normalized spec ASTs identical",
    {
      a: element(["x", "left", "alpha", "first"]),
      b: element(["y", "right", "beta", "second"]),
      k: between(-100, 100),
    },
    ({ a, b, k }) => {
      const expr1 = ["number/add", ["number/multiply", a, k], b];
      const expr2 = ["number/add", ["number/multiply", "pA", k], "pB"];
      const norm1 = JSON.stringify(
        normalizeSpecExpr(
          expr1,
          new Map([
            [a, "$p0"],
            [b, "$p1"],
          ])
        )
      );
      const norm2 = JSON.stringify(
        normalizeSpecExpr(
          expr2,
          new Map([
            ["pA", "$p0"],
            ["pB", "$p1"],
          ])
        )
      );
      expect(norm1).toBe(norm2);
    }
  );

  it.prop(
    "connecting two disjoint function clusters via co-consumption strictly increases cohesion",
    {
      leftSize: between(1, 8),
      rightSize: between(1, 8),
    },
    ({ leftSize, rightSize }) => {
      const nodes: string[] = [];
      const edges: [string, string][] = [];
      for (let i = 0; i < leftSize; i += 1) {
        nodes.push(`l${i}`);
        if (i > 0) {
          edges.push([`l${i - 1}`, `l${i}`]);
        }
      }
      for (let j = 0; j < rightSize; j += 1) {
        nodes.push(`r${j}`);
        if (j > 0) {
          edges.push([`r${j - 1}`, `r${j}`]);
        }
      }
      const beforeComp = connectedComponentsCount(nodes, edges);
      const afterComp = connectedComponentsCount(nodes, [
        ...edges,
        ["l0", "r0"],
      ]);
      expect(beforeComp).toBe(2);
      expect(afterComp).toBe(1);
      expect(componentCohesion(nodes.length, afterComp)).toBeGreaterThan(
        componentCohesion(nodes.length, beforeComp)
      );
    }
  );

  it.prop(
    "analyzeSpecCorpus connects constant-assembly and class-hub functions while keeping disconnected utility specs at 0% cohesion",
    {
      fnCount: between(2, 7),
      mode: element(["constant-assembly", "class-hub", "disconnected"]),
    },
    ({ fnCount, mode }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-cohesion-prop-"));
      try {
        const names = Array.from({ length: fnCount }, (_, i) => `fn${i}`);
        const target = "out.ts";
        writeFileSync(
          join(dir, target),
          "// Generated from specs/sample.lion.json\n",
          "utf8"
        );
        const functions = names.map((name, idx) => ({
          body:
            mode === "class-hub" && idx === fnCount - 1
              ? ["new", "HubClass"]
              : ["number/add", "x", idx],
          export: true,
          name,
          params: [["x", "number"]],
          returns: "number",
          runtimeOnly: true,
        }));
        const constants =
          mode === "constant-assembly"
            ? [
                {
                  export: true,
                  name: "module",
                  runtimeOnly: true,
                  value: Object.fromEntries(names.map((n) => [n, n])),
                },
              ]
            : [];
        const classes =
          mode === "class-hub"
            ? [
                {
                  fields: [],
                  methods: [
                    {
                      body: [
                        "begin",
                        ...names.slice(0, fnCount - 1).map((n) => [n, 1]),
                      ],
                      name: "runAll",
                      params: [],
                    },
                  ],
                  name: "HubClass",
                },
              ]
            : [];
        const spec = {
          classes,
          constants,
          description: "Synthetic cohesion property spec",
          functions,
          module: "synthetic-cohesion",
          target,
          tier: "compiled-module",
        };
        writeFileSync(
          join(dir, "sample.lion.json"),
          JSON.stringify(spec),
          "utf8"
        );
        const res = analyzeSpecCorpus(dir, ["sample.lion.json"], new Map());
        expect(res.nonBarrelSpecs).toBe(1);
        expect(res.meanNaiveCohesion).toBe(0);
        if (mode === "disconnected") {
          expect(res.meanFunctionalCohesion).toBe(0);
          expect(res.worstCohesion[0]?.components).toBe(fnCount);
        } else {
          expect(res.meanFunctionalCohesion).toBe(1);
          expect(res.worstCohesion[0]?.components).toBe(1);
        }
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 18 } }
  );

  it.prop(
    "analyzeConceptualCorpus ignores JSDoc and line comments when measuring topic-to-file locality",
    {
      commentStyle: element(["jsdoc", "line"]),
      extraCommentFiles: between(1, 5),
    },
    ({ commentStyle, extraCommentFiles }) => {
      const anchor = "does not fit";
      const realEmitter = {
        path: "packages/core/src/logic/fit.ts",
        text: `export const msg = (v: string) => \`\${v} ${anchor} schema\`;`,
      };
      const commentNoise = Array.from(
        { length: extraCommentFiles },
        (_, i) => ({
          path: `packages/core/src/logic/doc-${i}.ts`,
          text:
            commentStyle === "jsdoc"
              ? `/** Explains when a value ${anchor} a schema. */\nexport const ok${i} = ${i};`
              : `// Explains when a value ${anchor} a schema.\nexport const ok${i} = ${i};`,
        })
      );
      const res = analyzeConceptualCorpus(
        REPOSITORY,
        [realEmitter, ...commentNoise],
        {},
        []
      );
      const fitting = res.topicScattering.find((t) => t.topic === "fitting");
      expect(fitting?.fileCount).toBe(1);
      expect(fitting?.locality).toBe(1);
    },
    { arbitrary: { runs: 20 } }
  );
});

describe("Lion formal quality proof engine", () => {
  const sampleGrounded = (): GroundedCoverageInput => ({
    accountedNonCode: [["README.md", "markdown-documentation"]],
    analyzedFiles: [
      ["packages/core/src/a.ts", "ts-impl-ast"],
      ["specs/a.lion.json", "spec-ast-and-cohesion"],
      ["clients/python/client.py", "python-impl-ast"],
      ["skills/demo/run.mjs", "js-script-ast"],
    ],
    analyzedLangSymbols: [
      ["stdlib", "array/length"],
      ["special-form", "define"],
      ["error-kind", "EvaluationError"],
    ],
    files: [
      { ext: ".md", path: "README.md", topDir: "(root)" },
      { ext: ".ts", path: "packages/core/src/a.ts", topDir: "packages" },
      { ext: ".json", path: "specs/a.lion.json", topDir: "specs" },
      { ext: ".py", path: "clients/python/client.py", topDir: "clients" },
      { ext: ".mjs", path: "skills/demo/run.mjs", topDir: "skills" },
    ],
    langSymbols: [
      ["stdlib", "array/length"],
      ["special-form", "define"],
      ["error-kind", "EvaluationError"],
    ],
    packages: ["core"],
    topDirs: ["clients", "packages", "skills", "specs"],
  });

  it.effect(
    "proves comprehensiveness, completeness, and correctness on valid inputs and catches dropped files, cheated exclusions, unchecked packages/specs/symbols, cycles, and broken partitions",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const obs = ALL_METRIC_IDS.map((id) => [id, 0.5] as const);
        const parts = [["sample-universe", 10, 7, 3] as const];
        const grounded = sampleGrounded();

        const validRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [
            ["a.ts", "b.ts"],
            ["b.ts", "c.ts"],
          ],
          grounded
        );
        expect(validRes.proofs.comprehensiveness.holds).toBe(true);
        expect(validRes.proofs.completeness.holds).toBe(true);
        expect(validRes.proofs.correctness.holds).toBe(true);
        expect(validRes.proofs.comprehensiveness.obligations.length).toBe(10);
        expect(validRes.cyclicImportFiles).toEqual([]);
        for (const group of [
          validRes.proofs.comprehensiveness,
          validRes.proofs.completeness,
          validRes.proofs.correctness,
        ]) {
          for (const ob of group.obligations) {
            expect(ob.proved).toBe(true);
            expect(ob.valid).toBe(true);
          }
        }

        // Adversarial 1: drop 1 Python implementation file -> Lion catches it
        const droppedFileRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [],
          {
            ...grounded,
            analyzedFiles: grounded.analyzedFiles.filter(
              ([p]) => p !== "clients/python/client.py"
            ),
          }
        );
        expect(droppedFileRes.proofs.comprehensiveness.holds).toBe(false);
        expect(droppedFileRes.unaccountedRepoFiles).toContain(
          "clients/python/client.py"
        );
        expect(droppedFileRes.uncheckedImplFiles.length).toBe(1);

        // Adversarial 2: try to cheat by putting a .py file in accountedNonCode -> Lion blocks it
        const cheatExclRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [],
          {
            ...grounded,
            accountedNonCode: [
              ...grounded.accountedNonCode,
              ["clients/python/client.py", "non-code-metadata"],
            ],
            analyzedFiles: grounded.analyzedFiles.filter(
              ([p]) => p !== "clients/python/client.py"
            ),
          }
        );
        expect(cheatExclRes.proofs.comprehensiveness.holds).toBe(false);
        expect(cheatExclRes.illegallyExcludedImpls.length).toBe(1);

        // Adversarial 3: add an unanalyzed workspace package -> Lion catches it
        const uncheckedPkgRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [],
          {
            ...grounded,
            packages: [...grounded.packages, "mystery"],
          }
        );
        expect(uncheckedPkgRes.proofs.comprehensiveness.holds).toBe(false);
        expect(uncheckedPkgRes.uncheckedPackages).toContain("mystery");

        // Adversarial 4: drop a spec from spec-ast-and-cohesion -> Lion catches it
        const uncheckedSpecRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [],
          {
            ...grounded,
            analyzedFiles: grounded.analyzedFiles.filter(
              ([p]) => p !== "specs/a.lion.json"
            ),
          }
        );
        expect(uncheckedSpecRes.proofs.comprehensiveness.holds).toBe(false);
        expect(uncheckedSpecRes.uncheckedSpecs).toContain("specs/a.lion.json");

        // Adversarial 5: drop 1 core language symbol -> Lion catches it
        const uncheckedSymRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [],
          {
            ...grounded,
            analyzedLangSymbols: grounded.analyzedLangSymbols.slice(1),
          }
        );
        expect(uncheckedSymRes.proofs.comprehensiveness.holds).toBe(false);
        expect(uncheckedSymRes.uncheckedLangSymbols.length).toBe(1);

        const cycRes = yield* evaluateQualityProgram(
          lion,
          obs,
          parts,
          [
            ["a.ts", "b.ts"],
            ["b.ts", "a.ts"],
            ["c.ts", "a.ts"],
          ],
          grounded
        );
        expect([...cycRes.cyclicImportFiles].sort()).toEqual(["a.ts", "b.ts"]);

        const droppedRes = yield* evaluateQualityProgram(
          lion,
          obs.slice(1),
          parts,
          [],
          grounded
        );
        expect(droppedRes.proofs.completeness.holds).toBe(false);
        expect(droppedRes.unmeasuredMetrics).toContain(ALL_METRIC_IDS[0]);

        const brokenPartRes = yield* evaluateQualityProgram(
          lion,
          obs,
          [["sample-universe", 10, 6, 3]],
          [],
          grounded
        );
        expect(brokenPartRes.proofs.completeness.holds).toBe(false);
        expect(brokenPartRes.partitionMismatches.length).toBe(1);
      }),
    scaledTestTimeout(30_000)
  );

  it.effect(
    "evaluates live repository quality and proves whole-repo grounded comprehensiveness, completeness, and correctness with proof/valid?=true",
    () =>
      Effect.gen(function* () {
        const report = yield* measureQuality(REPOSITORY);
        expect(report.cells.length).toBe(6);
        expect(report.metrics.length).toBe(18);
        expect(report.unifiedHealth).toBeGreaterThan(0);
        expect(report.unifiedHealth).toBeLessThanOrEqual(1);
        expect(report.proof.coverage.totalRepoFiles).toBeGreaterThan(1000);
        expect(report.proof.coverage.totalImplFiles).toBeGreaterThan(1000);
        expect(report.proof.unaccountedRepoFiles).toEqual([]);
        expect(report.proof.uncheckedImplFiles).toEqual([]);
        expect(report.proof.illegallyExcludedImpls).toEqual([]);
        expect(report.proof.uncheckedPackages).toEqual([]);
        expect(report.proof.uncheckedTopDirs).toEqual([]);
        expect(report.proof.uncheckedSpecs).toEqual([]);
        expect(report.proof.uncheckedLangSymbols).toEqual([]);
        expect(report.proof.proofs.comprehensiveness.holds).toBe(true);
        expect(report.proof.proofs.completeness.holds).toBe(true);
        expect(report.proof.proofs.correctness.holds).toBe(true);
        const formatted = formatQualityReport(report, 3, true);
        expect(formatted).toContain("Grounded Whole-Repo Coverage Inventory");
        expect(formatted).toContain("comprehensiveness: PROVED & VALID");
        expect(formatted).toContain("completeness:      PROVED & VALID");
        expect(formatted).toContain("correctness:       PROVED & VALID");
      }),
    scaledTestTimeout(120_000)
  );
});

describe("shared repo-helpers properties", () => {
  it.prop(
    "isSafeRelativePath, isFrictionGateVerified, quoteFactRows, and isCliSubcommandName preserve boundary invariants",
    {
      name: element(["check", "serve", "lion", "export", "import", ""]),
      rel: element(["alpha", "beta", "gamma"]),
      rowCount: between(0, 5),
      segment: element(["a/b.ts", "/abs.ts", "../escape.ts", "a/../b.ts", ""]),
    },
    ({ name, rel, rowCount, segment }) => {
      const expectedSafe =
        segment.length > 0 &&
        !segment.startsWith("/") &&
        !segment.split("/").includes("..");
      expect(isSafeRelativePath(segment)).toBe(expectedSafe);

      const policies = new Set(["quality-handwritten-ts-clone-ceiling"]);
      const probes = new Set(["stage9-zero-handwritten-ts-clones"]);
      expect(
        isFrictionGateVerified(
          "policy:quality-handwritten-ts-clone-ceiling",
          REPOSITORY,
          policies,
          probes
        )
      ).toBe(true);
      expect(
        isFrictionGateVerified("policy:unknown", REPOSITORY, policies, probes)
      ).toBe(false);
      expect(
        isFrictionGateVerified(
          "probe:stage9-zero-handwritten-ts-clones",
          REPOSITORY,
          policies,
          probes
        )
      ).toBe(true);
      expect(
        isFrictionGateVerified("package.json", REPOSITORY, policies, probes)
      ).toBe(true);
      expect(
        isFrictionGateVerified("../package.json", REPOSITORY, policies, probes)
      ).toBe(false);

      const rows = Array.from({ length: rowCount }, (_, i) => [i, `v${i}`]);
      const quoted = quoteFactRows(rel, rows);
      if (rowCount === 0) {
        expect(quoted).toEqual([]);
      } else {
        expect(quoted.length).toBe(1);
        const factForm = quoted[0] as unknown[];
        expect(factForm[0]).toBe("fact");
        expect(factForm.length).toBe(rowCount + 1);
      }

      const expectedSubcmd =
        name !== "" &&
        name !== "lion" &&
        name !== "export" &&
        name !== "import";
      expect(isCliSubcommandName(name)).toBe(expectedSubcmd);
    }
  );
});
