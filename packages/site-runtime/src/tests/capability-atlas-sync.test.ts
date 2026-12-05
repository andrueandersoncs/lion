import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiProgram } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  collectLiveCapabilityInventory,
  type LiveCapabilityInventory,
  syncCapabilityAtlasProgram,
} from "../capability-atlas-sync.ts";

const REPOSITORY = resolve(import.meta.dirname, "../../../..");
const ATLAS_PATH = resolve(
  REPOSITORY,
  "packages/examples/capability-atlas.json"
);

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const safeToken = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

describe("live Capability Atlas synchronization", () => {
  const baseProgram = JSON.parse(
    readFileSync(ATLAS_PATH, "utf8")
  ) as readonly unknown[];
  const liveInventory = collectLiveCapabilityInventory(REPOSITORY);

  it.prop(
    "is strictly idempotent, propagates arbitrary live counts and newly added entries without dropping curated descriptions, and preserves valid accounting proofs",
    {
      extraCli: safeToken,
      extraForm: safeToken,
      extraPolicy: safeToken,
      extraStdlib: safeToken,
      extraUi: safeToken,
      metricsDelta: int(1, 20),
      theoremDelta: int(1, 50),
    },
    ({
      extraCli,
      extraForm,
      extraPolicy,
      extraStdlib,
      extraUi,
      metricsDelta,
      theoremDelta,
    }) => {
      const synthetic: LiveCapabilityInventory = {
        ...liveInventory,
        cliCommands: [...liveInventory.cliCommands, `x-${extraCli}`],
        compiledModuleCount: liveInventory.compiledModuleCount + metricsDelta,
        logicFormCount: liveInventory.logicFormCount + 1,
        packageSpecs: {
          ...liveInventory.packageSpecs,
          "@lionlang/metrics":
            (liveInventory.packageSpecs["@lionlang/metrics"] ?? 0) +
            metricsDelta,
        },
        policyInvariants: [
          ...liveInventory.policyInvariants,
          `x-inv-${extraPolicy}`,
        ],
        specialForms: [...liveInventory.specialForms, `x-form-${extraForm}`],
        stdlibFunctions: [
          ...liveInventory.stdlibFunctions,
          { name: `xmod/${extraStdlib}`, namespace: "xmod", tag: "" },
        ],
        totalSpecs: liveInventory.totalSpecs + metricsDelta,
        totalTheorems: liveInventory.totalTheorems + theoremDelta,
        uiKinds: [...liveInventory.uiKinds, `x-${extraUi}`],
      };

      const once = syncCapabilityAtlasProgram(baseProgram, synthetic);
      const twice = syncCapabilityAtlasProgram(once, synthetic);
      expect(twice).toEqual(once);

      const serialized = JSON.stringify(once);
      expect(serialized).toContain(`${synthetic.totalSpecs} Specs`);
      expect(serialized).toContain(`${synthetic.totalTheorems} Theorems`);
      expect(serialized).toContain(`x-form-${extraForm}`);
      expect(serialized).toContain(`xmod/${extraStdlib}`);
      expect(serialized).toContain(`lion x-${extraCli}`);
      expect(serialized).toContain(`ui/x-${extraUi}`);
      expect(serialized).toContain(`x-inv-${extraPolicy}`);
      // Preserves existing curated descriptions
      expect(serialized).toContain("Returns unevaluated JSON AST literal.");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "produces a formally verified @lionlang/ui program on the live repository with zero violations and exact spec accounting",
    () =>
      Effect.gen(function* () {
        expect(liveInventory.totalSpecs).toBe(
          liveInventory.verifiedKernelCount + liveInventory.compiledModuleCount
        );
        expect(liveInventory.coreTotalFiles).toBe(
          liveInventory.coreExtractedFiles +
            liveInventory.coreHostBoundaryFiles.length
        );
        expect(liveInventory.specialForms.length).toBe(
          liveInventory.functionalFormCount + liveInventory.logicFormCount
        );

        const synced = syncCapabilityAtlasProgram(baseProgram, liveInventory);
        const { verification } = yield* verifyUiProgram(synced, {
          id: "capability-atlas",
          title: "Lion Capability Atlas",
        });
        expect(verification.hardPassed).toBe(true);
        expect(verification.violations).toEqual([]);
      })
  );
});
