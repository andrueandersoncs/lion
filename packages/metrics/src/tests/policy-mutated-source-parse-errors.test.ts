import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import type { Mutation } from "../mutation.ts";
import {
  collectMutatedSourceParseErrorAtoms,
  collectMutatedSourceParseErrorAtomsFor,
  extraMutatedParseDiagnosticCount,
  formatMutatedParseDiagnosticSummary,
  formatMutatedSourceParseErrorHint,
  mutatedSourceParseErrorsExtension,
} from "../policy/mutated-source-parse-errors.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { POLICY_EXTENSIONS } from "../policy-extensions.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  safeIdentArb,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const countArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -5 }))
);

const diagListArb = Arbitrary.schema(
  Schema.Array(
    Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(24),
      Schema.isPattern(/^[a-zA-Z0-9_.: -]+$/)
    )
  ).check(Schema.isMaxLength(5))
);

describe("mutated-source-parse-errors modular policy invariant", () => {
  it.prop(
    "extraMutatedParseDiagnosticCount and formatMutatedParseDiagnosticSummary summarize diagnostic arrays accurately",
    {
      count: countArb,
      diags: diagListArb,
    },
    ({ count, diags }) => {
      expect(extraMutatedParseDiagnosticCount(count)).toBe(
        Math.max(0, count - 1)
      );
      const summary = formatMutatedParseDiagnosticSummary(diags);
      if (diags.length === 0) {
        expect(summary).toBe("TypeScript parse diagnostic");
      } else if (diags.length === 1) {
        expect(summary).toBe(diags[0]);
      } else {
        expect(summary).toBe(`${diags[0]} (+${diags.length - 1} more)`);
      }
    }
  );

  it.effect.prop(
    "flags every non-stale TS/JS mutation whose replacement breaks TypeScript parsing with kernel-verified why proofs and ignores clean, stale, or non-TS mutations",
    {
      badSlug: safeIdentArb,
      cleanSlug: safeIdentArb,
      fnIdent: safeIdentArb,
      includeSecondBroken: Arbitrary.schema(Schema.Boolean),
      jsonSlug: safeIdentArb,
    },
    ({ badSlug, cleanSlug, fnIdent, includeSecondBroken, jsonSlug }) =>
      Effect.gen(function* () {
        const badFile = `packages/metrics/src/bad-${badSlug}.ts`;
        const cleanFile = `packages/metrics/src/clean-${cleanSlug}.ts`;
        const jsonFile = `packages/metrics/src/data-${jsonSlug}.json`;
        const badNameA = `z-broken-${badSlug}`;
        const badNameB = `a-broken-${badSlug}`;

        const files = new Map<string, string>([
          [
            badFile,
            `export const ${fnIdent}A = (): number => 1;\nexport const ${fnIdent}B = (): number => 2;\n`,
          ],
          [cleanFile, `export const ${fnIdent}Clean = (): number => 3;\n`],
          [jsonFile, `{"value": 1}\n`],
        ]);
        const readText = (file: string): string | undefined => files.get(file);

        const cleanAndIgnored: Mutation[] = [
          {
            file: cleanFile,
            find: "=> 3;",
            name: `clean-${cleanSlug}`,
            replace: "=> 4;",
          },
          {
            file: badFile,
            find: "NOT_PRESENT_ANCHOR_XYZ",
            name: `stale-${badSlug}`,
            replace: "((( broken",
          },
          {
            file: jsonFile,
            find: '{"value": 1}',
            name: `json-${jsonSlug}`,
            replace: "{ broken",
          },
        ];

        const brokenMutations: Mutation[] = [
          {
            file: badFile,
            find: "=> 1;",
            name: badNameA,
            replace: "=> ((();",
          },
        ];
        if (includeSecondBroken) {
          brokenMutations.push({
            file: badFile,
            find: "=> 2;",
            name: badNameB,
            replace: "=> {{{ ]]] ;",
          });
        }

        const lion = yield* load(join(REPOSITORY, CORE));

        // Clean, stale, and non-TS mutations emit zero atoms and zero policy violations.
        const cleanAtoms = collectMutatedSourceParseErrorAtomsFor(
          cleanAndIgnored,
          REPOSITORY,
          undefined,
          readText
        );
        expect(cleanAtoms).toEqual([]);
        const cleanReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: cleanAtoms })
        );
        expect(
          violationsOfKind(cleanReport, "mutated-source-parse-error")
        ).toEqual([]);

        // Broken TS mutations emit deterministically sorted atoms and kernel-verified violations.
        const allMutations = [...cleanAndIgnored, ...brokenMutations];
        const brokenAtoms = collectMutatedSourceParseErrorAtomsFor(
          allMutations,
          REPOSITORY,
          undefined,
          readText
        );
        const expectedNames = includeSecondBroken
          ? [badNameB, badNameA]
          : [badNameA];
        expect(brokenAtoms).toHaveLength(expectedNames.length);
        for (let i = 0; i < expectedNames.length; i += 1) {
          const atom = brokenAtoms[i] as readonly unknown[];
          expect(atom[0]).toBe("mutated_source_parse_error");
          expect(atom[1]).toEqual(["quote", badFile]);
          expect(atom[2]).toEqual(["quote", expectedNames[i]]);
        }

        const brokenReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: brokenAtoms })
        );
        const hits = violationsOfKind(
          brokenReport,
          "mutated-source-parse-error"
        );
        expect(hits).toHaveLength(expectedNames.length);
        for (const expectedName of expectedNames) {
          const hit = hits.find(
            (v) =>
              v.subject === badFile && v.detail.startsWith(`${expectedName}: `)
          );
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
          if (hit !== undefined) {
            const policyHint = formatPolicyHint(hit);
            expect(policyHint).toContain("specs/metrics/mutations.lion.json");
            expect(policyHint).toContain(badFile);
            expect(formatMutatedSourceParseErrorHint(hit)).toContain(badFile);
          }
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it("returns empty atoms for repositories without packages/metrics/src/mutations.ts and returns undefined hint for unrelated kinds", () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), "lion-mut-parse-empty-"));
    try {
      expect(collectMutatedSourceParseErrorAtoms(emptyRoot)).toEqual([]);
    } finally {
      rmSync(emptyRoot, { force: true, recursive: true });
    }
    expect(
      formatMutatedSourceParseErrorHint({
        detail: "other",
        kind: "unrelated-policy-violation",
        subject: "packages/metrics/src/foo.ts",
      })
    ).toBeUndefined();
  });

  it.effect(
    "auto-discovers mutated-source-parse-errors in POLICY_EXTENSIONS and passes with zero violations on the live repository",
    () =>
      Effect.gen(function* () {
        expect(
          POLICY_EXTENSIONS.some(
            (ext) => ext.name === mutatedSourceParseErrorsExtension.name
          )
        ).toBe(true);
        const atoms = collectMutatedSourceParseErrorAtoms(REPOSITORY);
        expect(atoms).toEqual([]);
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: atoms })
        );
        expect(violationsOfKind(report, "mutated-source-parse-error")).toEqual(
          []
        );
      })
  );
});
