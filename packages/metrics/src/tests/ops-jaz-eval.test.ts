import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  buildOpsJazEvalArgs,
  isAllowedOpsAction,
  normalizeOpsJazEvalSuite,
  shouldSpawnOpsJazEval,
} from "../ops-kernel.ts";
import { createDefaultOpsUiState } from "../ops-ui.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

describe("Stage-8: Mission Control run-jaz-eval kernel and default lion runner", () => {
  it.prop(
    "defaults workerRunner/researchRunner to lion and enforces --provider agy --stage-proposals without overlap",
    {
      inFlight: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: -1 }))
      ),
      isNeon: Arbitrary.schema(Schema.Boolean),
      isValid: Arbitrary.schema(Schema.Boolean),
      slug: slugArb,
    },
    ({ inFlight, isNeon, isValid, slug }) => {
      const defaults = createDefaultOpsUiState();
      expect(defaults.drafts.workerRunner).toBe("lion");
      expect(defaults.drafts.researchRunner).toBe("lion");
      expect(isAllowedOpsAction("run-jaz-eval")).toBe(true);
      expect(normalizeOpsJazEvalSuite("meta-optimize")).toBe("meta-optimize");
      expect(normalizeOpsJazEvalSuite("trace-memory")).toBe("trace-memory");
      expect(normalizeOpsJazEvalSuite(`unknown-${slug}`)).toBe("trace-memory");

      expect(shouldSpawnOpsJazEval(inFlight, isValid, isNeon)).toBe(
        inFlight <= 0 && isValid && isNeon
      );

      const storePath = `/tmp/ops-${slug}.sqlite`;
      const argsWithStore = buildOpsJazEvalArgs(
        "trace-memory",
        "gemini-4-neon-low",
        storePath
      );
      expect(argsWithStore).toContain("--provider");
      expect(argsWithStore).toContain("agy");
      expect(argsWithStore).toContain("--stage-proposals");
      expect(argsWithStore).toContain("--store");
      expect(argsWithStore).toContain(storePath);

      const argsNoStore = buildOpsJazEvalArgs(
        "meta-optimize",
        "gemini-4-neon-high",
        ""
      );
      expect(argsNoStore).toContain("--stage-proposals");
      expect(argsNoStore).not.toContain("--store");
    },
    { arbitrary: { runs: 25 } }
  );
});
