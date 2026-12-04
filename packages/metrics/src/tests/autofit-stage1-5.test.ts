import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { parseScenarioSpec, validateScenarioResult } from "../scenario-qa.ts";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{2,10}$/))
);
const metricValArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 95, minimum: 10 }))
);

interface BuildExplorerModule {
  readonly checkExplorerPageProse: (
    page: unknown,
    database: unknown,
    reportText?: string
  ) => {
    readonly findings: readonly {
      readonly where: string;
      readonly words: readonly string[];
    }[];
    readonly judgingWords: readonly string[];
    readonly ok: boolean;
    readonly reportCheck?: {
      readonly judgingWords: readonly string[];
      readonly ok: boolean;
      readonly problems: readonly string[];
      readonly ungroundedNumbers: readonly string[];
    };
  };
}

const loadBuildExplorer = (): Promise<BuildExplorerModule> =>
  import(
    resolve(
      import.meta.dirname,
      "../../../../skills/lion-research/scripts/build-explorer.mjs"
    )
  ) as Promise<BuildExplorerModule>;

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

describe("Stage-1.5 wiring and DX friction fixes", () => {
  it.effect.prop(
    "build-explorer checkExplorerPageProse flags judging words in static page fields and verifies optional markdown report numbers against model facts",
    {
      groundedVal: metricValArb,
      hallucinatedVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 999, minimum: 200 }))
      ),
      topic: identArb,
    },
    ({ groundedVal, hallucinatedVal, topic }) =>
      Effect.promise(async () => {
        const mod = await loadBuildExplorer();
        const db = ["begin", ["fact", ["metric", topic, groundedVal]]];
        const cleanPage = {
          summary: `Observed ${topic} across small-value inputs.`,
          title: `Research on ${topic}`,
          views: [
            {
              blocks: [
                {
                  note: "All figures come from live model queries.",
                  title: "Overview",
                  type: "table",
                },
              ],
              name: "Summary",
            },
          ],
        };
        const clean = mod.checkExplorerPageProse(
          cleanPage,
          db,
          `Measured ${topic} at ${groundedVal}.`
        );
        expect(clean.ok).toBe(true);
        expect(clean.findings).toEqual([]);
        expect(clean.reportCheck?.ok).toBe(true);

        const dirtyPage = {
          ...cleanPage,
          summary: `A significant and promising result for ${topic}.`,
        };
        const dirty = mod.checkExplorerPageProse(
          dirtyPage,
          db,
          `Fabricated gain of ${hallucinatedVal} for ${topic}.`
        );
        expect(dirty.ok).toBe(false);
        expect(dirty.judgingWords).toEqual(
          expect.arrayContaining(["promising", "significant"])
        );
        expect(dirty.reportCheck?.ok).toBe(false);
        expect(dirty.reportCheck?.ungroundedNumbers).toContain(
          String(hallucinatedVal)
        );
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "validateSpecExpressions emits an actionable spread/object-spread hint whenever '...' is used as a call head inside array/make",
    {
      fnName: identArb,
      varName: identArb,
    },
    ({ fnName, varName }) => {
      const badSpec: LionModuleSpec = {
        description: "Test spread hint",
        functions: [
          {
            body: ["array/make", ["...", varName]],
            export: true,
            name: fnName,
            params: [[varName, "readonly string[]"]],
            returns: "readonly string[]",
            runtimeOnly: true,
          },
        ],
        module: "test-spread-hint",
        target: "packages/metrics/src/test-spread-hint.ts",
        theorems: [],
      };
      const errors = validateSpecExpressions(badSpec);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0]).toContain("spread");
      expect(errors[0]).toContain("object/spread");
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "qa/agent-hitl.md parses into stable Expect/Record IDs, flags omitted checks as 'not recorded', and loop eval-key prints a deterministic SHA-256 key",
    {
      omitIndex: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 0 }))
      ),
    },
    ({ omitIndex }) => {
      const specText = readFileSync(
        resolve(REPO_ROOT, "qa/agent-hitl.md"),
        "utf8"
      );
      const spec = parseScenarioSpec(specText);
      expect(spec.expectIds.length).toBe(6);
      expect(spec.recordIds).toEqual(["final-phase", "contract-valid"]);

      const omittedId = spec.expectIds[omitIndex] ?? spec.expectIds[0] ?? "";
      const partial = validateScenarioResult(spec, {
        checks: spec.expectIds
          .filter((id) => id !== omittedId)
          .map((id) => ({ evidence: "verified", id, status: "pass" as const })),
        recorded: { "contract-valid": true, "final-phase": "idle" },
      });
      expect(partial.ok).toBe(false);
      expect(partial.missingExpectIds).toEqual([omittedId]);
      expect(partial.checks.find((c) => c.id === omittedId)?.status).toBe(
        "not recorded"
      );

      const full = validateScenarioResult(spec, {
        checks: spec.expectIds.map((id) => ({
          evidence: "verified",
          id,
          status: "pass" as const,
        })),
        recorded: { "contract-valid": true, "final-phase": "idle" },
      });
      expect(full.ok).toBe(true);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "bun run loop eval-key outputs a stable 64-hex SHA-256 evalKey with sanityOk=true",
    {
      _seed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2, minimum: 1 }))
      ),
    },
    () => {
      const ran = spawnSync(
        "bun",
        ["run", "packages/metrics/loop.ts", "eval-key"],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
        }
      );
      expect(ran.status).toBe(0);
      const parsed = JSON.parse(ran.stdout) as {
        readonly basedOn: string;
        readonly evalKey: string;
        readonly sanityOk: boolean;
      };
      expect(parsed.evalKey).toMatch(SHA256_HEX_RE);
      expect(parsed.sanityOk).toBe(true);
      expect(parsed.basedOn).toBe("baseline");
    },
    { arbitrary: { runs: 2 } }
  );
});
