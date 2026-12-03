/**
 * Property-based tests for the modular `docs-model-merge-safety` policy
 * extension (`packages/metrics/src/policy/docs-model-merge-safety.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectDocsModelMergeSafetyAtoms,
  docsModelMergeSafetyExtension,
  measureGuidelineLineLengths,
} from "../policy/docs-model-merge-safety.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: docs-model-merge-safety", () => {
  it.effect.prop(
    "flags guideline-line-too-long iff a guideline line exceeds 1050 chars and docs-model-merge-unparseable iff a docs-model/repo/*.json fails round-trip",
    {
      badFormat: Schema.Boolean,
      excess: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 80 }))
      ),
      id: identArb,
      overCeiling: Schema.Boolean,
    },
    ({ badFormat, excess, id, overCeiling }) =>
      Effect.gen(function* () {
        const lineLen = overCeiling ? 1051 + excess : 40 + excess;
        const bullet = `- ${"x".repeat(lineLen - 2)}`;
        const doc = [
          "begin",
          [
            "fact",
            [
              "guideline",
              id,
              "Title",
              `${id}.md`,
              `guidelines/${id}.md`,
              "when",
              "summary",
              ["quote", ["# Heading", bullet]],
              1,
            ],
          ],
        ];
        const raw = badFormat
          ? JSON.stringify({ broken: true })
          : `${JSON.stringify(doc, null, 2)}\n`;

        if (!badFormat) {
          const measured = measureGuidelineLineLengths(raw);
          expect(measured).toEqual([
            { chars: 9, ref: `${id}[0]` },
            { chars: lineLen, ref: `${id}[1]` },
          ]);
        }

        const root = mkdtempSync(join(tmpdir(), "lion-docs-merge-pol-"));
        try {
          mkdirSync(join(root, "docs-model/repo"), { recursive: true });
          writeFileSync(join(root, "docs-model/repo/guidelines.json"), raw);
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: docsModelMergeSafetyExtension.collectAtoms(root, []),
            })
          );
          const unparseable = report.violations.find(
            (v) => v.kind === "docs-model-merge-unparseable"
          );
          const tooLong = report.violations.find(
            (v) => v.kind === "guideline-line-too-long"
          );
          expect(unparseable !== undefined).toBe(badFormat);
          expect(tooLong !== undefined).toBe(!badFormat && overCeiling);
          if (tooLong !== undefined) {
            expect(tooLong.proofValid).toBe(true);
            expect(formatPolicyHint(tooLong)).toContain("single-topic bullets");
          }
          if (unparseable !== undefined) {
            expect(unparseable.proofValid).toBe(true);
            expect(formatPolicyHint(unparseable)).toContain(
              "mergeDocsModelRepoJson"
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "live repository docs-model/repo/*.json passes docs-model-merge-safety with zero violations",
    {
      dummy: Arbitrary.schema(Schema.Literals([0])),
    },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const atoms = collectDocsModelMergeSafetyAtoms(REPOSITORY);
        expect(atoms.length).toBeGreaterThan(10);
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: atoms })
        );
        expect(
          report.violations.filter(
            (v) =>
              v.kind === "guideline-line-too-long" ||
              v.kind === "docs-model-merge-unparseable"
          )
        ).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );
});
