import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
        expect(liveInventory.cliCommands.length).toBeGreaterThanOrEqual(10);
        expect(liveInventory.stdlibFunctions.length).toBeGreaterThan(0);
        expect(liveInventory.policyInvariants.length).toBeGreaterThan(0);
        expect(liveInventory.uiKinds.length).toBeGreaterThan(0);

        const synced = syncCapabilityAtlasProgram(baseProgram, liveInventory);
        expect(JSON.stringify(synced)).not.toContain("All 0 CLI Subcommands");
        expect(JSON.stringify(synced)).toContain(
          `All ${liveInventory.cliCommands.length} CLI Subcommands`
        );
        const { verification } = yield* verifyUiProgram(synced, {
          id: "capability-atlas",
          title: "Lion Capability Atlas",
        });
        expect(verification.hardPassed).toBe(true);
        expect(verification.violations).toEqual([]);
      })
  );

  it.prop(
    "extracts CLI_SUBCOMMAND_REGISTRY commands identically for both quoted and unquoted object keys",
    {
      cmdA: safeToken,
      cmdB: safeToken,
      quoted: Arbitrary.schema(Schema.Boolean),
    },
    ({ cmdA, cmdB, quoted }) => {
      const a = `a-${cmdA}`;
      const b = `b-${cmdB}`;
      const dir = mkdtempSync(join(tmpdir(), "lion-cli-reg-"));
      try {
        mkdirSync(join(dir, "packages/cli/src"), { recursive: true });
        mkdirSync(join(dir, "packages/core/src"), { recursive: true });
        mkdirSync(join(dir, "policy/invariants"), { recursive: true });
        writeFileSync(
          join(dir, "policy/spec-targets.json"),
          JSON.stringify({ entries: [] }),
          "utf8"
        );
        const key = quoted ? '"name"' : "name";
        writeFileSync(
          join(dir, "packages/cli/src/index.ts"),
          `export const CLI_SUBCOMMAND_REGISTRY = [{ ${key}: "${a}" }, { ${key}: "${b}" }] as const;\n`,
          "utf8"
        );
        const inv = collectLiveCapabilityInventory(dir);
        expect(inv.cliCommands).toEqual([a, b]);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );
});
