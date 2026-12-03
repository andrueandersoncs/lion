/**
 * Property-based tests for the modular `unisolated-process-global-test` AST
 * policy extension (`packages/metrics/src/policy/unisolated-process-global-test.ts`).
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  findUnisolatedProcessGlobalTests,
  vitestConfigEnablesConcurrency,
} from "../policy/unisolated-process-global-test.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: unisolated-process-global-test", () => {
  it.effect.prop(
    "flags unisolated-process-global-test via modular AST PolicyExtension with kernel-verified why proofs iff process-global state is used inside an active concurrent scope",
    {
      concurrentMode: Arbitrary.schema(
        Schema.Literals([
          "config-concurrent",
          "describe-concurrent",
          "sequential",
        ])
      ),
      hazardKind: Arbitrary.schema(
        Schema.Literals([
          "memoryUsage",
          "helperMemoryUsage",
          "chdir",
          "envAssign",
          "envDelete",
          "exitCode",
          "failpoint",
          "viStubEnv",
        ])
      ),
      isolated: Schema.Boolean,
      slug: identArb,
    },
    ({ concurrentMode, hazardKind, isolated, slug }) =>
      Effect.gen(function* () {
        const configSrc =
          concurrentMode === "config-concurrent"
            ? "export default { test: { sequence: { concurrent: true } } };\n"
            : "export default { test: { include: ['src/**/*.test.ts'] } };\n";
        const defaultConcurrent = vitestConfigEnablesConcurrency(configSrc);
        expect(defaultConcurrent).toBe(concurrentMode === "config-concurrent");

        const helperDecl =
          hazardKind === "helperMemoryUsage"
            ? "const readHeap = () => process.memoryUsage().heapUsed;\n"
            : "";
        const bodyExprMap: Record<typeof hazardKind, string> = {
          chdir: 'process.chdir("/tmp");',
          envAssign: 'process.env.LION_DEMO = "1";',
          envDelete: "delete process.env.LION_DEMO;",
          exitCode: "process.exitCode = 1;",
          failpoint: 'armFailpoint("gc.before_delete", 1);',
          helperMemoryUsage: "const used = readHeap();",
          memoryUsage: "const used = process.memoryUsage().heapUsed;",
          viStubEnv: 'vi.stubEnv("LION_DEMO", "1");',
        };
        let describeHeader: string;
        if (isolated) {
          describeHeader = 'describe("suite", { concurrent: false }, () => {';
        } else if (concurrentMode === "describe-concurrent") {
          describeHeader = 'describe.concurrent("suite", () => {';
        } else {
          describeHeader = 'describe("suite", () => {';
        }
        const source = [
          "const readOnlyEnv = process.env.LION_RUNS;",
          helperDecl,
          describeHeader,
          '  it("checks", () => {',
          `    ${bodyExprMap[hazardKind]}`,
          "  });",
          "});",
        ].join("\n");

        const findings = findUnisolatedProcessGlobalTests(source, {
          defaultConcurrent,
          fileName: `${slug}.test.ts`,
        });
        const expectFlagged = !isolated && concurrentMode !== "sequential";
        expect(findings.length > 0).toBe(expectFlagged);

        const lion = yield* load(join(REPOSITORY, CORE));
        const relPath = `packages/${slug}/src/tests/${slug}.test.ts`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: findings.map((hit) => [
            "unisolated_process_global_test",
            ["quote", relPath],
            ["quote", `line ${hit.line}: ${hit.hazard}`],
          ]),
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) =>
            v.kind === "unisolated-process-global-test" && v.subject === relPath
        );
        if (expectFlagged) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("{ concurrent: false }");
          }
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 24 } }
  );
});
