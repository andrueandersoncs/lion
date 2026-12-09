import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  collectResearchLoopResilienceAtoms,
  RESEARCH_LOOP_RESILIENCE_EXTENSION,
} from "../policy/research-loop-resilience.ts";
import { REPOSITORY } from "../sources.ts";

const varNameArb = Arbitrary.schema(
  Schema.Literals(["crRes", "polRes", "expRes", "lintRes", "replayRes"])
);
const fileSlugArb = Arbitrary.schema(
  Schema.Literals(["audit-probe", "runner-helper", "diag-check", "loop-exec"])
);

describe("policy/invariants/research-loop-resilience", () => {
  it.prop(
    "passes with zero violations on the live repository and formats actionable violation hints",
    {
      subject: fileSlugArb,
    },
    ({ subject }) => {
      expect(collectResearchLoopResilienceAtoms(REPOSITORY)).toEqual([]);
      expect(RESEARCH_LOOP_RESILIENCE_EXTENSION.name).toBe(
        "research-loop-resilience"
      );
      const hint = RESEARCH_LOOP_RESILIENCE_EXTENSION.formatHint?.({
        detail: "swallowed-stdout-diagnostic: raw .stderr ?? .stdout",
        kind: "research-loop-resilience",
        subject: `packages/metrics/src/${subject}.ts`,
      });
      expect(hint).toContain(`packages/metrics/src/${subject}.ts`);
      expect(
        RESEARCH_LOOP_RESILIENCE_EXTENSION.formatHint?.({
          detail: "other",
          kind: "unrelated-policy",
          subject: "x",
        })
      ).toBeUndefined();
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "flags any non-test packages/metrics/src/*.ts file using raw .stderr ?? .stdout",
    {
      fileSlug: fileSlugArb,
      varName: varNameArb,
    },
    ({ fileSlug, varName }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-pol-res-loop-"));
      try {
        mkdirSync(join(dir, "packages/metrics/src"), { recursive: true });
        writeFileSync(
          join(dir, `packages/metrics/src/${fileSlug}.ts`),
          `export const fmt = (${varName}: { stderr?: string; stdout?: string }) => (${varName}.stderr ?? ${varName}.stdout) ?? "error";\n`,
          "utf8"
        );
        const atoms = collectResearchLoopResilienceAtoms(dir);
        const text = JSON.stringify(atoms);
        expect(text).toContain("swallowed-stdout-diagnostic");
        expect(text).toContain(`packages/metrics/src/${fileSlug}.ts`);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
