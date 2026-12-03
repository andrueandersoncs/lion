/**
 * Property-based tests for the modular `unscaled-test-timeout` AST policy
 * extension (`packages/metrics/src/policy/unscaled-test-timeout.ts`) and
 * `scaledTestTimeoutMs` helper.
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { scaledTestTimeoutMs } from "../../../../vitest.shared.ts";
import { load } from "../lion.ts";
import { findUnscaledTestTimeouts } from "../policy/unscaled-test-timeout.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: unscaled-test-timeout", () => {
  it.prop(
    "scaledTestTimeoutMs stays exact on idle untraced hosts and scales monotonically with host load and LION_TRACE_TIMEOUT_SCALE",
    {
      baseMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 300_000 }))
      ),
      cpuCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }))
      ),
      extraLoad: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
      ),
      traceScale: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 }))
      ),
    },
    ({ baseMs, cpuCount, extraLoad, traceScale }) => {
      const idle = scaledTestTimeoutMs(baseMs, cpuCount * 0.5, cpuCount, {});
      expect(idle).toBe(baseMs);
      const loaded = scaledTestTimeoutMs(
        baseMs,
        cpuCount * (1 + extraLoad * 0.5),
        cpuCount,
        {}
      );
      expect(loaded).toBeGreaterThanOrEqual(idle);
      const traced = scaledTestTimeoutMs(baseMs, cpuCount * 0.5, cpuCount, {
        LION_TRACE_TIMEOUT_SCALE: String(traceScale),
      });
      expect(traced).toBe(baseMs * traceScale);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "flags unscaled-test-timeout via modular AST PolicyExtension with kernel-verified why proofs while allowing scaled helpers, tiny sub-second timeouts, and non-Vitest APIs",
    {
      callForm: Arbitrary.schema(
        Schema.Literals(["it-inline", "it-prop-const", "beforeAll-positional"])
      ),
      rawMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 300_000 }))
      ),
      slug: identArb,
      tinyMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 }))
      ),
      useScaled: Schema.Boolean,
    },
    ({ callForm, rawMs, slug, tinyMs, useScaled }) =>
      Effect.gen(function* () {
        const timeoutExpr = useScaled
          ? `scaledTestTimeoutMs(${rawMs})`
          : String(rawMs);
        let snippet: string;
        if (callForm === "it-inline") {
          snippet = `it("case", () => {}, { timeout: ${timeoutExpr} });`;
        } else if (callForm === "it-prop-const") {
          snippet = `const OPTIONS = { arbitrary: { runs: 10 }, timeout: ${timeoutExpr} };\nit.prop("case", {}, () => {}, OPTIONS);`;
        } else {
          snippet = `beforeAll(() => {}, ${timeoutExpr});`;
        }
        const source = [
          `await page.waitForFunction("true", undefined, { timeout: ${rawMs} });`,
          `spawnSync("echo", ["hi"], { timeout: ${rawMs} });`,
          `it("tiny", () => {}, { timeout: ${tinyMs} });`,
          snippet,
        ].join("\n");

        const findings = findUnscaledTestTimeouts(source, `${slug}.test.ts`);
        if (useScaled) {
          expect(findings).toHaveLength(0);
        } else {
          expect(findings).toHaveLength(1);
          expect(findings[0]?.ms).toBe(rawMs);
        }

        const lion = yield* load(join(REPOSITORY, CORE));
        const relPath = `packages/${slug}/src/tests/${slug}.test.ts`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: findings.map((hit) => [
            "unscaled_test_timeout",
            ["quote", relPath],
            ["quote", `line ${hit.line}: ${hit.snippet}`],
          ]),
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "unscaled-test-timeout" && v.subject === relPath
        );
        if (useScaled) {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        } else {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("scaledTestTimeoutMs");
          }
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
