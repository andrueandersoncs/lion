import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  evaluateEfficacy,
  summarizeEfficacyResults,
  type TaskResult,
} from "../efficacy.ts";
import {
  classifyEfficacyMode,
  EFFICACY_ECONOMY_WEIGHT,
  EFFICACY_EXPRESSIBILITY_WEIGHT,
  EFFICACY_FAST_MS_THRESHOLD,
  EFFICACY_PASS_WEIGHT,
  EFFICACY_SPEED_WEIGHT,
  EFFICACY_TARGET_AST_NODES,
  efficacyWeightTotal,
  hasFullAstEconomy,
  isEfficacyTaskFast,
  isValidEfficacyPartition,
  sumEfficacyScoreComponents,
} from "../efficacy-kernel.ts";
import {
  countAstNodes,
  KB_TASKS,
  scaledResearchKbProgram,
} from "../efficacy-tasks.ts";
import { load } from "../lion.ts";
import {
  DEFAULT_TOOLING_FILE_LINE_CEILING,
  LEGACY_TOOLING_FILE_CEILINGS,
} from "../policy/tooling-file-size-ceiling.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 300 }))
);
const nonNegArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("research-KB efficacy benchmark & verified efficacy-kernel", () => {
  it("defines unique non-empty KB task entries in efficacy-tasks", () => {
    expect(KB_TASKS.length).toBeGreaterThan(0);
    const ids = KB_TASKS.map((t) => t.id);
    expect(new Set(ids).size).toBe(KB_TASKS.length);
  });
  it.prop(
    "efficacy-kernel enforces verified mode priority, fast/economy thresholds, partition invariants, and 100-point rubric bounds",
    {
      astNodes: intArb,
      inexpCount: nonNegArb,
      ms: intArb,
      nativeCount: nonNegArb,
      nativePassed: boolArb,
      workCount: nonNegArb,
      workaroundPassed: boolArb,
    },
    ({
      astNodes,
      inexpCount,
      ms,
      nativeCount,
      nativePassed,
      workCount,
      workaroundPassed,
    }) => {
      const mode = classifyEfficacyMode(nativePassed, workaroundPassed);
      if (nativePassed) {
        expect(mode).toBe("native");
      } else if (workaroundPassed) {
        expect(mode).toBe("workaround");
      } else {
        expect(mode).toBe("inexpressible");
      }

      const passed = nativePassed || workaroundPassed;
      expect(isEfficacyTaskFast(passed, ms, EFFICACY_FAST_MS_THRESHOLD)).toBe(
        passed && ms < EFFICACY_FAST_MS_THRESHOLD
      );
      expect(
        hasFullAstEconomy(passed, astNodes, EFFICACY_TARGET_AST_NODES)
      ).toBe(passed && astNodes > 0 && astNodes <= EFFICACY_TARGET_AST_NODES);

      const passedCount = nativeCount + workCount;
      const totalCount = passedCount + inexpCount;
      expect(
        isValidEfficacyPartition(
          passedCount,
          nativeCount,
          workCount,
          inexpCount,
          totalCount
        )
      ).toBe(true);
      expect(
        isValidEfficacyPartition(
          passedCount + 1,
          nativeCount,
          workCount,
          inexpCount,
          totalCount
        )
      ).toBe(false);

      expect(efficacyWeightTotal()).toBe(100);
      expect(
        sumEfficacyScoreComponents(
          EFFICACY_PASS_WEIGHT,
          EFFICACY_EXPRESSIBILITY_WEIGHT,
          EFFICACY_ECONOMY_WEIGHT,
          EFFICACY_SPEED_WEIGHT
        )
      ).toBe(100);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "summarizeEfficacyResults satisfies verified partition invariants and stays bounded in [0, 100]",
    {
      entries: Arbitrary.array(
        Arbitrary.schema(
          Schema.Struct({
            astNodes: Schema.Int.check(
              Schema.isBetween({ minimum: 10, maximum: 400 })
            ),
            ms: Schema.Int.check(
              Schema.isBetween({ minimum: 0, maximum: 120 })
            ),
            nativePassed: Schema.Boolean,
            workaroundPassed: Schema.Boolean,
          })
        ),
        { maxLength: 16, minLength: 0 }
      ),
    },
    ({ entries }) => {
      const results: TaskResult[] = entries.map((e, i) => {
        const mode = classifyEfficacyMode(e.nativePassed, e.workaroundPassed);
        const passed = mode !== "inexpressible";
        return {
          astNodes: passed ? e.astNodes : 0,
          category: "chronology",
          id: `t-${i}`,
          mode,
          ms: e.ms,
          passed,
          programBytes: passed ? e.astNodes * 4 : 0,
          snapshotBytes: passed ? e.astNodes * 6 : 0,
        };
      });
      const summary = summarizeEfficacyResults(results, 12);
      expect(
        isValidEfficacyPartition(
          summary.passedCount,
          summary.nativeCount,
          summary.workaroundCount,
          summary.inexpressibleCount,
          summary.totalCount
        )
      ).toBe(true);
      expect(summary.compositeScore).toBeGreaterThanOrEqual(0);
      expect(summary.compositeScore).toBeLessThanOrEqual(100);
      expect(summary.fastCount).toBeLessThanOrEqual(summary.passedCount);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "countAstNodes counts every leaf and container node strictly and efficacy.ts stays under default ceiling with legacy ceiling retired",
    {
      items: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
        ),
        { maxLength: 8 }
      ),
    },
    ({ items }) => {
      expect(countAstNodes(null)).toBe(1);
      expect(countAstNodes("leaf")).toBe(1);
      expect(countAstNodes(items)).toBe(1 + items.length);
      expect(countAstNodes({ a: items, b: 1 })).toBe(
        1 + (1 + items.length) + 1
      );
      const src = readFileSync(
        join(REPOSITORY, "packages/metrics/src/efficacy.ts"),
        "utf8"
      );
      expect(src.split("\n").length).toBeLessThanOrEqual(
        DEFAULT_TOOLING_FILE_LINE_CEILING
      );
      expect(
        Object.hasOwn(
          LEGACY_TOOLING_FILE_CEILINGS,
          "packages/metrics/src/efficacy.ts"
        )
      ).toBe(false);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "scaledResearchKbProgram produces a valid begin program with optional feature queries",
    {
      hasNewFeatures: Arbitrary.schema(Schema.Boolean),
    },
    ({ hasNewFeatures }) => {
      const prog = scaledResearchKbProgram(
        hasNewFeatures
      ) as readonly unknown[];
      expect(prog[0]).toBe("begin");
      const queryObj = prog.at(-1) as Record<string, unknown>;
      expect(queryObj).toHaveProperty("corroborated");
      expect("lca" in queryObj).toBe(hasNewFeatures);
      expect("doms" in queryObj).toBe(hasNewFeatures);
      expect("parsed" in queryObj).toBe(hasNewFeatures);
      expect(countAstNodes(prog)).toBeGreaterThan(100);
    }
  );

  it.effect.prop(
    "every KB efficacy task passes natively with bounded AST size",
    {
      index: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ minimum: 0, maximum: KB_TASKS.length - 1 })
        )
      ),
    },
    ({ index }) =>
      Effect.gen(function* () {
        const sourceDir = join(REPOSITORY, CORE);
        const lion = yield* load(sourceDir);
        const summary = yield* evaluateEfficacy(sourceDir, lion);
        const result = summary.results[index];
        expect(result?.passed).toBe(true);
        expect(result?.mode).toBe("native");
        expect(result?.astNodes ?? 0).toBeGreaterThan(0);
        expect(summary.passedCount).toBe(KB_TASKS.length);
        expect(summary.nativeCount).toBe(KB_TASKS.length);
        expect(
          isValidEfficacyPartition(
            summary.passedCount,
            summary.nativeCount,
            summary.workaroundCount,
            summary.inexpressibleCount,
            summary.totalCount
          )
        ).toBe(true);
      }),
    { arbitrary: { runs: 1 } }
  );
});
