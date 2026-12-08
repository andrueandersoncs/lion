import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { evaluateEfficacy } from "../efficacy.ts";
import {
  countAstNodes,
  KB_TASKS,
  scaledResearchKbProgram,
} from "../efficacy-tasks.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

describe("research-KB efficacy benchmark", () => {
  it("defines unique non-empty KB task entries in efficacy-tasks", () => {
    expect(KB_TASKS.length).toBeGreaterThan(0);
    const ids = KB_TASKS.map((t) => t.id);
    expect(new Set(ids).size).toBe(KB_TASKS.length);
  });

  it.prop(
    "countAstNodes counts every leaf and container node strictly",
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
    }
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
      }),
    { arbitrary: { runs: 1 } }
  );
});
