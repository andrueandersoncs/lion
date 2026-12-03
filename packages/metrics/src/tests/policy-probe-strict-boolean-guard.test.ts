/**
 * Property-based tests for the modular `probe-strict-boolean-guard` policy
 * extension (`packages/metrics/src/policy/probe-strict-boolean-guard.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectProbeStrictBooleanGuards,
  findStrictBooleanGuards,
  probeStrictBooleanGuardExtension,
} from "../policy/probe-strict-boolean-guard.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension: probe-strict-boolean-guard", () => {
  it.effect.prop(
    "flags probe-strict-boolean-guard iff an unquoted eager boolean/and or boolean/or combines a file/collection guard with a repo reader",
    {
      comb: Arbitrary.schema(
        Schema.Literals(["boolean/and", "boolean/or", "and", "or"])
      ),
      guardOp: Arbitrary.schema(
        Schema.Literals([
          "repo/files",
          "array/length",
          "array/empty?",
          "array/includes?",
          "none",
        ])
      ),
      quoted: Schema.Boolean,
      readOp: Arbitrary.schema(
        Schema.Literals(["repo/read", "repo/json", "repo/exports", "none"])
      ),
      slug: identArb,
      wrapInCond: Schema.Boolean,
    },
    ({ comb, guardOp, quoted, readOp, slug, wrapInCond }) =>
      Effect.gen(function* () {
        const guardExprMap: Record<typeof guardOp, unknown> = {
          "array/empty?": ["array/empty?", "files"],
          "array/includes?": ["array/includes?", "files", `${slug}.ts`],
          "array/length": ["array/length", "files"],
          none: ["=", 1, 1],
          "repo/files": ["repo/files", `packages/${slug}`],
        };
        const readExpr =
          readOp === "none"
            ? ["string/includes", "txt", ["quote", "ok"]]
            : ["string/includes", [readOp, `${slug}.ts`], ["quote", "ok"]];
        const rawExpr = [comb, guardExprMap[guardOp], readExpr];
        const expr = wrapInCond
          ? ["cond", [rawExpr, ["quote", "ok"]], ["else", ["quote", "no"]]]
          : rawExpr;
        const program = quoted ? ["quote", expr] : expr;

        const isEager = comb === "boolean/and" || comb === "boolean/or";
        const expectedFlag =
          !quoted && isEager && guardOp !== "none" && readOp !== "none";

        const findings = findStrictBooleanGuards(program);
        expect(findings.length > 0).toBe(expectedFlag);

        const root = mkdtempSync(join(tmpdir(), "lion-probe-sbg-"));
        try {
          mkdirSync(join(root, "history/research/probes"), { recursive: true });
          writeFileSync(
            join(root, `history/research/probes/${slug}.json`),
            JSON.stringify([{ area: "metrics", case: `p-${slug}`, program }])
          );
          const records = collectProbeStrictBooleanGuards(root);
          expect(records.length > 0).toBe(expectedFlag);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: probeStrictBooleanGuardExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) => v.kind === "probe-strict-boolean-guard"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("short-circuiting");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
