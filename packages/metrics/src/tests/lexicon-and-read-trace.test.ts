/** Property-based tests for project-scoped settled lexicons, advisory unreached mass, read-trace economy calibration, and the Lion TLA+ model. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import {
  appendReadTraceRead,
  calibrateReadTrace,
  calibrateReadTraces,
  computeUnreachedMass,
  countTopLevelSymbols,
  loadReadTraceSnapshots,
  type ProductionFileInput,
  predictReadTraceClosure,
  type ReadTraceDefectRecord,
  type ReadTraceRunRecord,
  readTraceCachePath,
  recordReadTraceSnapshot,
} from "../reach-health.ts";
import {
  classifyReadTraceOutcome,
  computeReadTraceCoveragePercent,
  computeUnreachedFileCount,
  isStrictlyAfterSnapshot,
} from "../reach-health-kernel.ts";
import {
  checkRejectedNames,
  type LexiconTerm,
  mergeProjectLexicon,
  type ProjectLexicon,
  renderCompactWithin,
  splitIdentifierSegments,
} from "../vocabulary.ts";
import {
  canLiftLexiconRejection,
  clampLexiconBudget,
  compareLexiconPriority,
  estimateLexiconTokens,
  fitsLexiconBudget,
  LEXICON_MAX_TOKENS,
  lexiconRenderTierRank,
  nextDegradedLexiconTier,
  shouldSilenceToolDefault,
} from "../vocabulary-kernel.ts";
import { between, element, word } from "./generators.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const safeTermName = element([
  "taxonomy",
  "consequence",
  "pipeline",
  "artifact",
  "workflow",
  "telemetry",
]);

describe("verified vocabulary-kernel & reach-health-kernel properties", () => {
  it.prop(
    "clampLexiconBudget stays in [0, 2000], estimateLexiconTokens is monotone ceil(n/4), and nextDegradedLexiconTier strictly descends",
    {
      a: between(-500, 10_000),
      b: between(-500, 10_000),
      req: between(-100, 5000),
      tier: element(["full", "name", "dropped"] as const),
    },
    ({ a, b, req, tier }) => {
      const clamped = clampLexiconBudget(req);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(LEXICON_MAX_TOKENS);
      expect(fitsLexiconBudget(clamped, LEXICON_MAX_TOKENS)).toBe(true);

      const ta = estimateLexiconTokens(a);
      const tb = estimateLexiconTokens(b);
      expect(ta).toBeGreaterThanOrEqual(0);
      if (a <= b) {
        expect(ta).toBeLessThanOrEqual(tb);
      }

      const next = nextDegradedLexiconTier(tier);
      if (tier === "dropped") {
        expect(next).toBe("dropped");
      } else {
        expect(lexiconRenderTierRank(next)).toBeLessThan(
          lexiconRenderTierRank(tier)
        );
      }
      expect(canLiftLexiconRejection(false)).toBe(false);
      expect(canLiftLexiconRejection(true)).toBe(true);
    }
  );

  it.prop(
    "compareLexiconPriority puts protected ahead of unprotected and newer ahead of older",
    {
      t1: between(0, 10_000),
      t2: between(0, 10_000),
    },
    ({ t1, t2 }) => {
      expect(compareLexiconPriority(true, t1, false, t2)).toBe(-1);
      expect(compareLexiconPriority(false, t1, true, t2)).toBe(1);
      if (t1 > t2) {
        expect(compareLexiconPriority(false, t1, false, t2)).toBe(-1);
      } else if (t1 < t2) {
        expect(compareLexiconPriority(false, t1, false, t2)).toBe(1);
      } else {
        expect(compareLexiconPriority(false, t1, false, t2)).toBe(0);
      }
    }
  );

  it.prop(
    "reach-health-kernel enforces strict post-snapshot causality, defect-dominates-clean, and unreached file conservation",
    {
      eventAt: between(0, 500),
      hasLaterDefect: Schema.Boolean,
      hasLaterFailingRun: Schema.Boolean,
      hasLaterPassingRun: Schema.Boolean,
      overlap: between(0, 50),
      reached: between(0, 80),
      read: between(0, 50),
      snapAt: between(0, 500),
      total: between(0, 80),
    },
    ({
      eventAt,
      hasLaterDefect,
      hasLaterFailingRun,
      hasLaterPassingRun,
      overlap,
      reached,
      read,
      snapAt,
      total,
    }) => {
      expect(isStrictlyAfterSnapshot(eventAt, snapAt)).toBe(eventAt > snapAt);
      const outcome = classifyReadTraceOutcome(
        hasLaterDefect,
        hasLaterFailingRun,
        hasLaterPassingRun
      );
      if (hasLaterDefect || hasLaterFailingRun) {
        expect(outcome).toBe("defect");
      } else if (hasLaterPassingRun) {
        expect(outcome).toBe("clean");
      } else {
        expect(outcome).toBe("unknown");
      }

      const cov = computeReadTraceCoveragePercent(overlap, read);
      expect(cov).toBeGreaterThanOrEqual(0);
      expect(cov).toBeLessThanOrEqual(100);

      const unreached = computeUnreachedFileCount(total, reached);
      expect(unreached).toBeGreaterThanOrEqual(0);
      expect(unreached).toBeLessThanOrEqual(total);
      if (reached <= total) {
        expect(unreached + reached).toBe(total);
      }
    }
  );
});

describe("project-scoped settled lexicon: silencing, rejected names, and budgeted rendering", () => {
  it.prop(
    "project terms silence tool defaults and renderCompactWithin strictly obeys <= maxTokens even with no project layer",
    {
      budget: between(0, 2500),
      hasProjectLayer: Schema.Boolean,
      includeToolDefaults: Schema.Boolean,
      toolCount: between(1, 25),
    },
    ({ budget, hasProjectLayer, includeToolDefaults, toolCount }) => {
      const toolDefaults: LexiconTerm[] = Array.from(
        { length: toolCount },
        (_, i) => ({
          definition: `Tool-owned default term number ${i} with a verbose explanation designed to stress token budgets across adopters ${"x".repeat(80)}`,
          lastNamedAt: 100 + i,
          name: `toolterm${i}`,
          protected: i === 0,
          rejected: [`oldtool${i}`],
        })
      );
      const projectTerms: LexiconTerm[] = hasProjectLayer
        ? [
            {
              definition: "Core protected domain concept owned by the project.",
              lastNamedAt: 500,
              name: "toolterm0",
              protected: true,
              rejected: ["legacyconcept"],
            },
            {
              definition: "Recent project-specific vocabulary entry.",
              lastNamedAt: 900,
              name: "projrecent",
            },
            {
              definition:
                "Older project vocabulary entry that degrades before recent entries.",
              lastNamedAt: 10,
              name: "projolder",
            },
          ]
        : [];

      const lexicon: ProjectLexicon = {
        includeToolDefaults,
        terms: projectTerms,
        toolDefaults,
      };

      const merged = mergeProjectLexicon(lexicon);
      if (hasProjectLayer) {
        expect(merged.silencedToolDefaults).toContain("toolterm0");
        if (!includeToolDefaults) {
          expect(merged.silencedToolDefaults.length).toBe(toolCount);
          expect(merged.terms.every((t) => t.source === "project")).toBe(true);
        }
      }
      expect(
        shouldSilenceToolDefault(
          true,
          false,
          hasProjectLayer,
          includeToolDefaults
        )
      ).toBe(true);

      const rendered = renderCompactWithin(lexicon, budget);
      const effectiveCap = clampLexiconBudget(budget);
      expect(rendered.maxTokens).toBe(effectiveCap);
      expect(rendered.tokens).toBeLessThanOrEqual(effectiveCap);
      expect(rendered.tokens).toBeLessThanOrEqual(LEXICON_MAX_TOKENS);
      expect(estimateLexiconTokens(rendered.text.length)).toBeLessThanOrEqual(
        effectiveCap
      );

      // Recency & protection order: if older project term is kept full, protected and newer must also be kept full.
      if (hasProjectLayer && rendered.fullNames.includes("projolder")) {
        expect(rendered.fullNames).toContain("toolterm0");
        expect(rendered.fullNames).toContain("projrecent");
      }
    }
  );

  it.prop(
    "checkRejectedNames catches both code identifiers and prose/records, ignores uncited lifts, and honors cited decision lifts",
    {
      badWord: safeTermName,
      decisionText: element(["", "   ", "history/notes/lift-approved.json"]),
      preferredWord: safeTermName,
    },
    ({ badWord, decisionText, preferredWord }) => {
      const cap = badWord.charAt(0).toUpperCase() + badWord.slice(1);
      const lexicon: ProjectLexicon = {
        liftedRejections:
          decisionText.length > 0 || decisionText === ""
            ? [{ decision: decisionText, rejected: badWord }]
            : [],
        terms: [
          {
            definition: "Canonical settled term",
            name: preferredWord,
            rejected: [badWord],
          },
        ],
      };

      const sources = [
        {
          path: "src/module.ts",
          text: [
            `const handle${cap}Record = 1;`,
            `// Documentation prose mentioning ${badWord} directly`,
            `const unrelated = "prefix${badWord}suffix";`,
          ].join("\n"),
        },
        {
          path: "history/journal/entry.json",
          text: JSON.stringify({ note: `Uses ${badWord} in a record` }),
        },
      ];

      expect(splitIdentifierSegments(`handle${cap}Record`)).toContain(badWord);

      const result = checkRejectedNames(lexicon, sources);
      const isCited = decisionText.trim().length > 0;
      if (isCited) {
        expect(result.hits).toHaveLength(0);
        expect(result.ignoredUncitedLifts).toHaveLength(0);
      } else {
        expect(result.ignoredUncitedLifts).toContain(badWord);
        expect(result.hits.some((h) => h.kind === "identifier")).toBe(true);
        expect(
          result.hits.some(
            (h) => h.kind === "prose" && h.path === "src/module.ts"
          )
        ).toBe(true);
        expect(
          result.hits.some(
            (h) => h.kind === "prose" && h.path === "history/journal/entry.json"
          )
        ).toBe(true);
        // Word boundary check: prefix<badWord>suffix must not match as prose on line 3
        expect(
          result.hits.some(
            (h) =>
              h.path === "src/module.ts" && h.line === 3 && h.kind === "prose"
          )
        ).toBe(false);
      }
    }
  );
});

describe("advisory unreached production-file mass & gitignored read-trace calibration", () => {
  it.prop(
    "computeUnreachedMass conserves total mass, separates test detectors & unknown-reach checks, and sorts unreached-first",
    {
      prodCount: between(1, 10),
      reachedPrefix: between(0, 10),
      testCount: between(0, 4),
    },
    ({ prodCount, reachedPrefix, testCount }) => {
      const prodFiles: ProductionFileInput[] = Array.from(
        { length: prodCount },
        (_, i) => ({
          path:
            i % 2 === 0
              ? `packages/alpha/src/f${i}.ts`
              : `packages/beta/src/f${i}.ts`,
          text: `export const val${i} = ${i};\nexport function fn${i}() { return ${i}; }\n`,
        })
      );
      const reachedPaths = prodFiles
        .slice(0, Math.min(reachedPrefix, prodCount))
        .map((f) => f.path);
      const extraTests = Array.from(
        { length: testCount },
        (_, i) => `packages/alpha/src/tests/t${i}.test.ts`
      );

      const report = computeUnreachedMass(
        {
          tests: [
            {
              package: "packages/alpha",
              reaches: reachedPaths,
              repository: false,
              seconds: 0.2,
              test: "packages/alpha/src/tests/covered.test.ts",
            },
            {
              package: "packages/alpha",
              reaches: [],
              repository: true,
              seconds: 1.0,
              test: "packages/alpha: command-oracle",
            },
          ],
        },
        [
          ...prodFiles,
          {
            path: "packages/beta/src/tests/inline.test.ts",
            text: "export const x = 1;",
          },
        ],
        extraTests
      );

      expect(report.advisory).toBe(true);
      expect(report.totalMass.files).toBe(prodCount);
      expect(report.unreachedMass.files + report.reachedFileCount).toBe(
        report.totalMass.files
      );
      expect(report.unreachedMass.lines).toBeLessThanOrEqual(
        report.totalMass.lines
      );
      expect(report.unreachedMass.symbols).toBeLessThanOrEqual(
        report.totalMass.symbols
      );
      expect(report.testFileCount).toBe(testCount + 1);
      const expectedUnknown =
        reachedPaths.length === 0
          ? [
              "packages/alpha/src/tests/covered.test.ts",
              "packages/alpha: command-oracle",
            ]
          : ["packages/alpha: command-oracle"];
      expect(report.unknownReachChecks).toEqual(expectedUnknown);
      expect(
        countTopLevelSymbols("export const a = 1;\ninterface B {}\n")
      ).toBe(2);
      for (let i = 1; i < report.components.length; i += 1) {
        const prev = report.components[i - 1];
        const curr = report.components[i];
        if (prev && curr) {
          expect(prev.unreachedMass.files).toBeGreaterThanOrEqual(
            curr.unreachedMass.files
          );
        }
      }
    }
  );

  it.prop(
    "calibrateReadTrace partitions sets cleanly, enforces strict post-snapshot causality, and guarantees defect dominates clean",
    {
      defectDelta: between(-20, 20),
      runDelta: between(-20, 20),
      runPassed: Schema.Boolean,
      snapAt: between(50, 200),
    },
    ({ defectDelta, runDelta, runPassed, snapAt }) => {
      const closure = predictReadTraceClosure(
        ["packages/metrics/src/a.ts"],
        [
          {
            from: "packages/metrics/src/a.ts",
            to: "packages/metrics/src/b.ts",
          },
          {
            from: "packages/metrics/src/c.ts",
            to: "packages/metrics/src/a.ts",
          },
        ],
        { "packages/metrics/src/a.ts": "specs/metrics/a.lion.json" },
        { "packages/metrics/src/a.ts": 400, "packages/metrics/src/b.ts": 200 }
      );
      expect(closure.predicted).toEqual([
        "packages/metrics/src/a.ts",
        "packages/metrics/src/b.ts",
        "packages/metrics/src/c.ts",
        "specs/metrics/a.lion.json",
      ]);
      expect(closure.totalTokens).toBe(150);

      const snapshot = {
        at: snapAt,
        kind: "snapshot" as const,
        patch: ["packages/metrics/src/a.ts"],
        predicted: closure.predicted,
        read: ["packages/metrics/src/a.ts", "packages/metrics/src/outside.ts"],
        sessionId: "sess-prop",
      };

      const defects: ReadTraceDefectRecord[] = [
        {
          at: snapAt + defectDelta,
          files: ["packages/metrics/src/a.ts"],
          id: "df-1",
        },
      ];
      const runs: ReadTraceRunRecord[] = [
        {
          at: snapAt + runDelta,
          files: ["packages/metrics/src/a.ts"],
          id: "run-1",
          passed: runPassed,
        },
      ];

      const entry = calibrateReadTrace(snapshot, defects, runs);
      expect(entry.overlap).toEqual(["packages/metrics/src/a.ts"]);
      expect(entry.readOutside).toEqual(["packages/metrics/src/outside.ts"]);
      expect(entry.coveredAllRead).toBe(false);
      expect(entry.coveragePercent).toBe(50);

      const laterDefect = defectDelta > 0;
      const laterRun = runDelta > 0;
      let expectedOutcome: "defect" | "clean" | "unknown" = "unknown";
      if (laterDefect || (laterRun && !runPassed)) {
        expectedOutcome = "defect";
      } else if (laterRun && runPassed) {
        expectedOutcome = "clean";
      }
      expect(entry.outcome).toBe(expectedOutcome);

      const agg = calibrateReadTraces([snapshot], defects, runs);
      expect(agg.totalSnapshots).toBe(1);
      expect(agg.byOutcome[expectedOutcome].count).toBe(1);
    }
  );

  it.prop(
    "readTraceCachePath confines all raw traces strictly inside gitignored .lion/cache/traces/ and round-trips snapshots",
    {
      rawSession: element([
        "normal-session",
        "../../escape-attempt",
        "sess/with/slashes",
        "...dots...",
      ]),
      stem: word,
    },
    ({ rawSession, stem }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-read-trace-"));
      try {
        const cachePath = readTraceCachePath(dir, `${rawSession}-${stem}`);
        const tracesRoot = join(resolve(dir), ".lion", "cache", "traces");
        const rel = relative(tracesRoot, cachePath);
        expect(rel.startsWith("..")).toBe(false);
        expect(rel.includes("/")).toBe(false);
        expect(cachePath.endsWith(".jsonl")).toBe(true);

        // Escaping target file is refused
        expect(
          appendReadTraceRead(dir, rawSession, "../outside-repo.ts", 100)
        ).toBeUndefined();

        // Confined file read + snapshot round-trip cleanly
        const ev = appendReadTraceRead(
          dir,
          rawSession,
          "packages/metrics/src/vocabulary.ts",
          100
        );
        expect(ev?.path).toBe("packages/metrics/src/vocabulary.ts");

        recordReadTraceSnapshot(
          dir,
          rawSession,
          ["packages/metrics/src/vocabulary.ts"],
          ["packages/metrics/src/vocabulary.ts"],
          ["packages/metrics/src/vocabulary.ts"],
          200
        );

        const loaded = loadReadTraceSnapshots(dir);
        expect(loaded).toHaveLength(1);
        expect(loaded[0]?.at).toBe(200);
        expect(loaded[0]?.patch).toEqual([
          "packages/metrics/src/vocabulary.ts",
        ]);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    }
  );

  it.effect(
    "packages/metrics/lexicon-and-read-trace-tla.lion.json proves all 8 formal & TLA+ checks (proof/valid? = true)",
    () =>
      Effect.gen(function* () {
        const src = readFileSync(
          join(
            REPO_ROOT,
            "packages/metrics/lexicon-and-read-trace-tla.lion.json"
          ),
          "utf8"
        );
        const tlaProgram = yield* readJson(src);
        const results = (yield* run(tlaProgram, stdlib)) as readonly {
          readonly holds: boolean;
          readonly kind: string;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(results).toHaveLength(8);
        for (const check of results) {
          expect(check.holds, `TLA+ check ${check.name} holds`).toBe(true);
          expect(check.valid, `TLA+ check ${check.name} valid`).toBe(true);
        }
      })
  );
});
