import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  classifyConflicts,
  GENERATED_PREFIXES,
  isGeneratedPath,
  STATIC_GENERATED_FILES,
} from "../regen.ts";

describe("regen conflict classification", () => {
  it.prop(
    "partitions conflicted paths into generated outputs vs handwritten sources without loss",
    {
      extraGenerated: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "packages/core/src/logic/sat-kernel.ts",
            "packages/core/src/numbers/exact-math.ts",
          ])
        )
      ),
      handwritten: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "packages/history/src/plan.ts",
            "packages/ui/src/styles.css",
            "docs-model/repo/agents.json",
          ])
        )
      ),
      prefixPaths: Arbitrary.schema(
        Schema.Array(
          Schema.Literals([
            "docs/artifacts/cloud-iam-spof-auditor.html",
            "guidelines/testing.md",
          ])
        )
      ),
    },
    ({ extraGenerated, handwritten, prefixPaths }) => {
      const targets = new Set<string>([
        ...STATIC_GENERATED_FILES,
        ...extraGenerated,
      ]);
      const all = [...extraGenerated, ...prefixPaths, ...handwritten];
      const { generated, handwritten: kept } = classifyConflicts(all, targets);

      expect(generated.length + kept.length).toBe(all.length);
      for (const path of generated) {
        expect(isGeneratedPath(path, targets)).toBe(true);
      }
      for (const path of kept) {
        expect(isGeneratedPath(path, targets)).toBe(false);
        expect(
          GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix))
        ).toBe(false);
      }
      expect(STATIC_GENERATED_FILES.has("docs/lion-ui.js")).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );
});
