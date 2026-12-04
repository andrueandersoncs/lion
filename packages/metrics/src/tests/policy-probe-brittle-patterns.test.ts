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
  CANONICAL_PROBE_BINDINGS,
  collectProbeBrittlePatterns,
  findBrittleProbePatterns,
  findHardcodedCatalogCountNeedles,
  findUnquotedBindingNeedles,
  isHardcodedCatalogCountNeedle,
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
          expect(records.some((r) => r.kind === "brittle-numeric")).toBe(
            expectedFlag
          );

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

  it.effect.prop(
    "flags probe-unquoted-binding-needle iff a string-needle op receives a bare unshadowed canonical Lion stdlib/repo/special-form binding",
    {
      binding: Arbitrary.schema(
        Schema.Literals([
          "string/matches?",
          "array/includes?",
          "number/add",
          "repo/read",
          "cond",
          "define",
          "in",
        ])
      ),
      op: Arbitrary.schema(
        Schema.Literals([
          "string/includes",
          "string/startsWith",
          "string/endsWith",
          "string/indexOf",
          "string/split",
          "string/matches?",
          "repo/includes-normalized?",
        ])
      ),
      mode: Arbitrary.schema(
        Schema.Literals(["bare", "quoted", "shadowed", "non-binding"])
      ),
      slug: identArb,
    },
    ({ binding, mode, op, slug }) =>
      Effect.gen(function* () {
        expect(CANONICAL_PROBE_BINDINGS.has(binding)).toBe(true);
        let needleArg: unknown = binding;
        if (mode === "quoted") {
          needleArg = ["quote", binding];
        } else if (mode === "non-binding") {
          needleArg = `packages/${slug}/index.ts`;
        }
        const call = [op, "src", needleArg];
        const program =
          mode === "shadowed"
            ? ["begin", ["define", binding, "val"], call]
            : call;
        const expectedFlag = mode === "bare";

        expect(findUnquotedBindingNeedles(program).length > 0).toBe(
          expectedFlag
        );

        const root = mkdtempSync(join(tmpdir(), "lion-probe-bind-"));
        try {
          mkdirSync(join(root, "history/research/probes"), { recursive: true });
          writeFileSync(
            join(root, `history/research/probes/${slug}.json`),
            JSON.stringify([{ area: "record", case: `b-${slug}`, program }])
          );
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: probeBrittlePatternsExtension.collectAtoms(root, []),
            })
          );
          const hit = report.violations.find(
            (v) => v.kind === "probe-unquoted-binding-needle"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain('["quote"');
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "flags probe-hardcoded-catalog-count on positive gallery/app count literals while allowing negated regression checks and dynamic string/concat",
    {
      count: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
      mode: Arbitrary.schema(
        Schema.Literals([
          "positive-apps",
          "positive-explore",
          "negated",
          "dynamic",
        ])
      ),
      slug: identArb,
    },
    ({ count, mode, slug }) =>
      Effect.gen(function* () {
        const appsNeedle = `<span>${count} Apps</span>`;
        const exploreNeedle = `Explore ${count} interactive Lion apps`;
        expect(isHardcodedCatalogCountNeedle(appsNeedle)).toBe(true);
        expect(isHardcodedCatalogCountNeedle(exploreNeedle)).toBe(true);

        let program: unknown;
        if (mode === "positive-apps") {
          program = ["string/includes", "pg", ["quote", appsNeedle]];
        } else if (mode === "positive-explore") {
          program = ["string/includes", "pg", ["quote", exploreNeedle]];
        } else if (mode === "negated") {
          program = [
            "not",
            ["string/includes", "pg", ["quote", exploreNeedle]],
          ];
        } else {
          program = [
            "string/includes",
            "pg",
            [
              "string/concat",
              "<span>",
              ["number/toString", "n"],
              " Apps</span>",
            ],
          ];
        }
        const expectedFlag =
          mode === "positive-apps" || mode === "positive-explore";
        expect(findHardcodedCatalogCountNeedles(program).length > 0).toBe(
          expectedFlag
        );

        const root = mkdtempSync(join(tmpdir(), "lion-probe-count-"));
        try {
          mkdirSync(join(root, "history/research/probes"), { recursive: true });
          writeFileSync(
            join(root, `history/research/probes/${slug}.json`),
            JSON.stringify([{ area: "docs", case: `c-${slug}`, program }])
          );
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: probeBrittlePatternsExtension.collectAtoms(root, []),
            })
          );
          const hit = report.violations.find(
            (v) => v.kind === "probe-hardcoded-catalog-count"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("site-catalog.lion.json");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "live repository history/research/probes/*.json has zero brittle numeric substrings and zero unquoted binding needles",
    {
      dummy: Arbitrary.schema(Schema.Literals([0])),
    },
    () => {
      expect(collectProbeBrittlePatterns(REPOSITORY)).toEqual([]);
    },
    { arbitrary: { runs: 1 } }
  );
});
