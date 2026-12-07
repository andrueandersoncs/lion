/**
 * Property-based tests for Lion's modular `research-core-parity` policy gate
 * (`policy/invariants/research-core-parity.json`).
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditStandaloneSkillScript,
  checkCanonicalTypographicSurface,
  checkCoreNormalizerConsumer,
  collectResearchCoreParityAtoms,
  extractDeclaredRelations,
  researchCoreParityExtension,
} from "../policy/research-core-parity.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const relNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{2,14}$/))
);

const arityArb = Arbitrary.schema(
  Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ maximum: 6, minimum: 1 })
  )
);

describe("research-core-parity modular policy invariant", () => {
  it.prop(
    "extractDeclaredRelations recovers exact sorted (name, arity) pairs from arbitrary Lion programs",
    {
      arityA: arityArb,
      arityB: arityArb,
      nameA: relNameArb,
      nameB: relNameArb,
    },
    ({ arityA, arityB, nameA, nameB }) => {
      const colsA = Array.from({ length: arityA }, (_, i) => `c${i}`);
      const colsB = Array.from({ length: arityB }, (_, i) => `d${i}`);
      const program = [
        "begin",
        ["schema", "Ignored", { id: "value/string?" }],
        ["relation", nameA, colsA, { key: "c0" }],
        ["fact", ["other", "x"]],
        ["relation", nameB, colsB],
        "ready",
      ];
      const extracted = extractDeclaredRelations(program);
      const expected = new Map<string, number>([
        [nameA, arityA],
        [nameB, arityB],
      ]);
      expect(extracted).toEqual(
        [...expected.entries()]
          .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
          .map(([name, arity]) => ({ arity, name }))
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "policy flags missing relations and arity mismatches between skill core and repo core, and passes when aligned",
    {
      arity: arityArb,
      relName: relNameArb,
    },
    ({ arity, relName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));

        const missingReport = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: [
            ["skill_research_core_relation", ["quote", relName], arity],
          ],
        });
        const missingViolations = missingReport.violations.filter(
          (v) => v.kind === "research-core-relation-drift"
        );
        expect(missingViolations).toHaveLength(1);
        expect(missingViolations[0]).toMatchObject({
          detail: "missing in research/steps/00-core.json",
          kind: "research-core-relation-drift",
          proofValid: true,
          subject: relName,
        });
        const firstMissing = missingViolations[0];
        expect(firstMissing).toBeDefined();
        if (firstMissing !== undefined) {
          expect(formatPolicyHint(firstMissing)).toContain(relName);
        }

        const mismatchReport = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: [
            ["skill_research_core_relation", ["quote", relName], arity],
            ["repo_research_core_relation", ["quote", relName], arity + 1],
          ],
        });
        const mismatchViolations = mismatchReport.violations.filter(
          (v) => v.kind === "research-core-relation-drift"
        );
        expect(mismatchViolations).toHaveLength(1);
        expect(mismatchViolations[0]).toMatchObject({
          detail: "arity mismatch with skills/lion-research/assets/core.json",
          kind: "research-core-relation-drift",
          proofValid: true,
          subject: relName,
        });

        const alignedReport = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: [
            ["skill_research_core_relation", ["quote", relName], arity],
            ["repo_research_core_relation", ["quote", relName], arity],
          ],
        });
        expect(
          alignedReport.violations.filter(
            (v) => v.kind === "research-core-relation-drift"
          )
        ).toEqual([]);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "live repository research/steps/00-core.json satisfies research-core-parity with zero drift",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const atoms = collectResearchCoreParityAtoms(REPOSITORY);
        expect(atoms.length).toBeGreaterThan(0);
        expect(researchCoreParityExtension.name).toBe("research-core-parity");
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: atoms,
        });
        expect(
          report.violations.filter(
            (v) =>
              v.kind === "research-core-relation-drift" ||
              v.kind === "typographic-normalizer-drift" ||
              v.kind === "skill-standalone-import"
          )
        ).toEqual([]);
      })
  );

  it.effect.prop(
    "policy flags typographic-normalizer-drift and skill-standalone-import violations and passes when synced and standalone",
    {
      slug: relNameArb,
    },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const surface = `skills/${slug}/scripts/check-quotes.mjs`;
        expect(
          checkCanonicalTypographicSurface(
            "const SINGLE_QUOTES = /[\\u2018\\u2019\\u201a\\u201b\\u2032]/g;\nconst DOUBLE_QUOTES = /[\\u201c\\u201d\\u201e\\u201f\\u2033]/g;\nconst DASHES = /[\\u2010-\\u2015\\u2212]/g;\nconst ELLIPSIS = /\\u2026/g;\nconst WHITESPACE = /\\s+/g;\nexport const normalize = (s) => s;",
            "export const normalize"
          )
        ).toBe(true);
        expect(
          checkCanonicalTypographicSurface(
            "export const normalize = (s) => s;",
            "export const normalize"
          )
        ).toBe(false);
        expect(
          checkCoreNormalizerConsumer(
            'import { normalizeText } from "@lionlang/core/modules/string";\nconst y = normalizeText(x);'
          )
        ).toBe(true);
        expect(
          auditStandaloneSkillScript('import { readFileSync } from "node:fs";')
        ).toBe(true);
        expect(
          auditStandaloneSkillScript(
            'import { normalizeText } from "@lionlang/core/modules/string";'
          )
        ).toBe(false);
        expect(
          auditStandaloneSkillScript(
            'import { isMain } from "../../lion-reasoning/scripts/lib.mjs";'
          )
        ).toBe(false);

        const violationReport = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: [
            ["typographic_normalizer_surface", ["quote", surface], false],
            ["skill_standalone_script", ["quote", surface], false],
          ],
        });
        const normHit = violationReport.violations.find(
          (v) =>
            v.kind === "typographic-normalizer-drift" && v.subject === surface
        );
        const standaloneHit = violationReport.violations.find(
          (v) => v.kind === "skill-standalone-import" && v.subject === surface
        );
        expect(normHit?.proofValid).toBe(true);
        expect(standaloneHit?.proofValid).toBe(true);
        if (normHit !== undefined) {
          expect(formatPolicyHint(normHit)).toContain(surface);
        }
        if (standaloneHit !== undefined) {
          expect(formatPolicyHint(standaloneHit)).toContain(surface);
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
