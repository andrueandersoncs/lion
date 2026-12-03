/**
 * Property-based tests for the modular `probe-brittle-patterns` policy
 * extension (`packages/metrics/src/policy/probe-brittle-patterns.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectProbeBrittlePatterns,
  findBrittleProbePatterns,
  isUndelimitedTrailingNumber,
  probeBrittlePatternsExtension,
} from "../policy/probe-brittle-patterns.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: probe-brittle-patterns", () => {
  it.prop(
    "isUndelimitedTrailingNumber flags separator+digits needles and accepts closing delimiters or alphanumeric IDs",
    {
      digits: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }))
      ),
      key: identArb,
      sep: Arbitrary.schema(Schema.Literals([": ", " = ", "(", ", ", " => "])),
      suffix: Arbitrary.schema(Schema.Literals(["}", ",", ")", ";", " "])),
    },
    ({ digits, key, sep, suffix }) => {
      const undelimited = `${key}${sep}${digits}`;
      const delimited = `${undelimited}${suffix}`;
      const identWithDigit = `${key}${digits}`;
      expect(isUndelimitedTrailingNumber(undelimited)).toBe(true);
      expect(isUndelimitedTrailingNumber(delimited)).toBe(false);
      expect(isUndelimitedTrailingNumber(identWithDigit)).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "flags probe-brittle-substring iff an unquoted negated substring check uses an undelimited trailing numeric literal",
    {
      delimited: Schema.Boolean,
      digits: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }))
      ),
      negationForm: Arbitrary.schema(
        Schema.Literals(["not", "boolean/not", "eq-false", "positive"])
      ),
      op: Arbitrary.schema(
        Schema.Literals([
          "string/includes",
          "repo/includes-normalized?",
          "string/matches?",
        ])
      ),
      quoted: Schema.Boolean,
      slug: identArb,
      wrapInCond: Schema.Boolean,
    },
    ({ delimited, digits, negationForm, op, quoted, slug, wrapInCond }) =>
      Effect.gen(function* () {
        const needle = delimited ? `${slug}: ${digits},` : `${slug}: ${digits}`;
        const call = [op, "src", needle];
        let expr: unknown = call;
        if (negationForm === "not" || negationForm === "boolean/not") {
          expr = [negationForm, call];
        } else if (negationForm === "eq-false") {
          expr = ["=", call, false];
        }
        const wrapped = wrapInCond
          ? ["cond", [expr, ["quote", "ok"]], ["else", ["quote", "no"]]]
          : expr;
        const program = quoted ? ["quote", wrapped] : wrapped;

        const isSubstringOp =
          op === "string/includes" || op === "repo/includes-normalized?";
        const isNegated = negationForm !== "positive";
        const expectedFlag =
          !quoted && isNegated && isSubstringOp && !delimited;

        const findings = findBrittleProbePatterns(program);
        expect(findings.length > 0).toBe(expectedFlag);

        const root = mkdtempSync(join(tmpdir(), "lion-probe-brittle-"));
        try {
          mkdirSync(join(root, "history/research/probes"), { recursive: true });
          writeFileSync(
            join(root, `history/research/probes/${slug}.json`),
            JSON.stringify([{ area: "record", case: `p-${slug}`, program }])
          );
          const records = collectProbeBrittlePatterns(root);
          expect(records.length > 0).toBe(expectedFlag);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: probeBrittlePatternsExtension.collectAtoms(root, []),
            })
          );
          const hit = report.violations.find(
            (v) => v.kind === "probe-brittle-substring"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("string/matches?");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "live repository history/research/probes/*.json has zero brittle negated numeric substring checks",
    {
      dummy: Arbitrary.schema(Schema.Literals([0])),
    },
    () => {
      expect(collectProbeBrittlePatterns(REPOSITORY)).toEqual([]);
    },
    { arbitrary: { runs: 1 } }
  );
});
