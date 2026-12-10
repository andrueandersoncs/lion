import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis";
import { readJson, run } from "@lionlang/core/evaluation";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas";
import { makeUiBindings } from "@lionlang/ui";
import { Arbitrary, Effect, Schema } from "effect";

const EXAMPLES_DIR = join(import.meta.dirname, "..");

const EXAMPLE_JSON_FILES = readdirSync(EXAMPLES_DIR)
  .filter(
    (name) =>
      name.endsWith(".json") &&
      name !== "package.json" &&
      name !== "tsconfig.json"
  )
  .sort();

const RUNNABLE_CORE_EXAMPLES = [
  "analytical-aggregates-and-hll.json",
  "bisimulation-cofix.json",
  "hypergraph-schedule.json",
  "learn-lion.json",
  "logic.json",
  "schemas.json",
  "unified-billing-and-contracts.json",
] as const;

const RUNNABLE_UI_EXAMPLES = [
  "agent-work-queue.json",
  "booking-rules.json",
  "cloud-cost-sla-optimizer.json",
  "cloud-iam-spof-auditor.json",
  "company-brain.json",
  "consensus-liveness-refinement.json",
  "deploy-policy.json",
  "engineering-dev-graph.json",
  "governed-enterprise-ontology.json",
  "graph-as-code-agent-memory.json",
  "hardware-program.json",
  "pricing-margin-guardrail.json",
  "regulatory-compliance-prover.json",
  "research-graph.json",
  "research-stream.json",
  "service-graph.json",
  "treasury-ledger-conservation.json",
  "verified-escrow-protocol.json",
  "verified-ui-ux-studio.json",
] as const;

const uiEnv = { ...stdlib, ...makeUiBindings() };

const intIndex = (length: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ maximum: length - 1, minimum: 0 }))
  );

describe("packages/examples verification", () => {
  it("contains every consolidated example including learn-lion.json", () => {
    expect(EXAMPLE_JSON_FILES).toContain("learn-lion.json");
    expect(EXAMPLE_JSON_FILES.length).toBeGreaterThanOrEqual(20);
  });

  it.effect.prop(
    "every JSON example decodes cleanly with zero static analysis errors",
    {
      index: intIndex(EXAMPLE_JSON_FILES.length),
    },
    ({ index }) =>
      Effect.gen(function* () {
        const file = EXAMPLE_JSON_FILES[index];
        if (!file) {
          return;
        }
        const raw = readFileSync(join(EXAMPLES_DIR, file), "utf8");
        const parsed = yield* readJson(raw);
        const findings = flattenAnalysis(
          analyze(parsed as LionExpressionType, { ...stdlib })
        );
        const errors = findings
          .filter((f) => f.diagnostic !== undefined)
          .map((f) => ({ at: f.pointer, diagnostic: f.diagnostic }));
        expect(errors, `${file}: ${JSON.stringify(errors)}`).toEqual([]);
      }),
    { arbitrary: { runs: EXAMPLE_JSON_FILES.length * 2 } }
  );

  it.effect(
    "all JSON examples pass static decoding and analysis deterministically",
    () =>
      Effect.gen(function* () {
        for (const file of EXAMPLE_JSON_FILES) {
          const raw = readFileSync(join(EXAMPLES_DIR, file), "utf8");
          const parsed = yield* readJson(raw);
          const findings = flattenAnalysis(
            analyze(parsed as LionExpressionType, { ...stdlib })
          );
          const errors = findings
            .filter((f) => f.diagnostic !== undefined)
            .map((f) => ({ at: f.pointer, diagnostic: f.diagnostic }));
          expect(errors, `${file}: ${JSON.stringify(errors)}`).toEqual([]);
        }
      })
  );

  it.effect.prop(
    "every standalone core JSON example evaluates cleanly against stdlib",
    {
      index: intIndex(RUNNABLE_CORE_EXAMPLES.length),
    },
    ({ index }) =>
      Effect.gen(function* () {
        const file = RUNNABLE_CORE_EXAMPLES[index];
        if (!file) {
          return;
        }
        const raw = readFileSync(join(EXAMPLES_DIR, file), "utf8");
        const parsed = yield* readJson(raw);
        const result = yield* run(parsed, stdlib);
        expect(result).toBeDefined();
        if (file === "learn-lion.json") {
          expect((result as { readonly allPassed?: boolean }).allPassed).toBe(
            true
          );
        }
      }),
    { arbitrary: { runs: RUNNABLE_CORE_EXAMPLES.length * 2 } }
  );

  it.effect.prop(
    "every standalone ui/* studio JSON example evaluates cleanly against stdlib + makeUiBindings()",
    {
      index: intIndex(RUNNABLE_UI_EXAMPLES.length),
    },
    ({ index }) =>
      Effect.gen(function* () {
        const file = RUNNABLE_UI_EXAMPLES[index];
        if (!file) {
          return;
        }
        const raw = readFileSync(join(EXAMPLES_DIR, file), "utf8");
        const parsed = yield* readJson(raw);
        const result = yield* run(parsed, uiEnv);
        expect(result, file).toBeDefined();
        expect(result, file).not.toBeNull();
      }),
    { arbitrary: { runs: RUNNABLE_UI_EXAMPLES.length * 2 } }
  );

  it.effect(
    "all 19 ui/* studio JSON examples execute cleanly deterministically",
    () =>
      Effect.gen(function* () {
        for (const file of RUNNABLE_UI_EXAMPLES) {
          const raw = readFileSync(join(EXAMPLES_DIR, file), "utf8");
          const parsed = yield* readJson(raw);
          const result = yield* run(parsed, uiEnv);
          expect(result, file).toBeDefined();
          expect(result, file).not.toBeNull();
        }
      })
  );
});
