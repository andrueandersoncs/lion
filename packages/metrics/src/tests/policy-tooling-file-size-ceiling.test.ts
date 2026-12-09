/**
 * Property-based tests for the modular `tooling-file-size-ceiling` policy
 * extension (`packages/metrics/src/policy/tooling-file-size-ceiling.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectToolingFileSizeMeasurements,
  DEFAULT_TOOLING_FILE_LINE_CEILING,
} from "../policy/tooling-file-size-ceiling.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension: tooling-file-size-ceiling", () => {
  it.effect.prop(
    "flags tooling-file-size-ceiling iff a tooling file exceeds its default or legacy ceiling, and flags stale-tooling-file-ceiling iff a legacy file shrinks to <= 1000 lines",
    {
      isLegacy: Schema.Boolean,
      lineCount: Arbitrary.schema(
        Schema.Literals([400, 1000, 1001, 1200, 1201])
      ),
      pkg: Arbitrary.schema(Schema.Literals(["cli", "history", "metrics"])),
      slug: identArb,
    },
    ({ isLegacy, lineCount, pkg, slug }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-tooling-size-"));
        try {
          const rel = `packages/${pkg}/src/${slug}.ts`;
          mkdirSync(join(root, `packages/${pkg}/src`), { recursive: true });
          writeFileSync(
            join(root, rel),
            Array.from({ length: lineCount }, () => "// x").join("\n")
          );
          const legacyCeiling = 1200;
          const legacyMap = isLegacy ? { [rel]: legacyCeiling } : {};
          const measured = collectToolingFileSizeMeasurements(root, legacyMap);
          expect(measured).toEqual([
            {
              actual: lineCount,
              ceiling: isLegacy
                ? legacyCeiling
                : DEFAULT_TOOLING_FILE_LINE_CEILING,
              isLegacy,
              path: rel,
            },
          ]);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: measured.map((m) => [
              "tooling_file_lines",
              ["quote", m.path],
              m.actual,
              m.ceiling,
              m.isLegacy,
            ]),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const sizeHit = report.violations.find(
            (v) => v.kind === "tooling-file-size-ceiling" && v.subject === rel
          );
          const staleHit = report.violations.find(
            (v) => v.kind === "stale-tooling-file-ceiling" && v.subject === rel
          );

          const expectedOver =
            lineCount >
            (isLegacy ? legacyCeiling : DEFAULT_TOOLING_FILE_LINE_CEILING);
          const expectedStale =
            isLegacy && lineCount <= DEFAULT_TOOLING_FILE_LINE_CEILING;

          expect(sizeHit !== undefined).toBe(expectedOver);
          if (sizeHit !== undefined) {
            expect(sizeHit.proofValid).toBe(true);
            expect(formatPolicyHint(sizeHit)).toContain("sibling module");
          }

          expect(staleHit !== undefined).toBe(expectedStale);
          if (staleHit !== undefined) {
            expect(staleHit.proofValid).toBe(true);
            expect(formatPolicyHint(staleHit)).toContain(
              "tooling-file-size-ceiling.ts"
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "flags tooling-overhead-budget iff ceil(tooling * 1000 / language) exceeds the ceiling, and stale-tooling-overhead-ceiling iff it sits 20 permille or more under it",
    {
      language: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
      ),
      tooling: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 200_000 }))
      ),
    },
    ({ language, tooling }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: [["tooling_overhead", tooling, language]],
        });
        const ratio = Math.ceil((tooling * 1000) / language);
        const ceiling = 1566;
        const over = report.violations.find(
          (v) => v.kind === "tooling-overhead-budget"
        );
        const stale = report.violations.find(
          (v) => v.kind === "stale-tooling-overhead-ceiling"
        );
        expect(over !== undefined).toBe(ratio > ceiling);
        expect(stale !== undefined).toBe(ratio + 20 < ceiling);
        if (over !== undefined) {
          expect(over.proofValid).toBe(true);
          expect(formatPolicyHint(over)).toContain("HIGH-GENIUS-REVIEW.md #1");
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
