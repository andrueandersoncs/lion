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
import { Arbitrary, Schema } from "effect";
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

const safeToken = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

describe("live Capability Atlas synchronization", () => {
  const baseProgram = JSON.parse(
    readFileSync(ATLAS_PATH, "utf8")
  ) as readonly unknown[];
  const liveInventory = collectLiveCapabilityInventory(REPOSITORY);

  it.prop(
    "is strictly idempotent, propagates arbitrary live special form and primitive counts without dropping curated content",
    {
      extraForm: safeToken,
      extraPrim: safeToken,
    },
    ({ extraForm, extraPrim }) => {
      const synthetic: LiveCapabilityInventory = {
        ...liveInventory,
        logicFormCount: liveInventory.logicFormCount + 1,
        primitives: [...liveInventory.primitives, `x/${extraPrim}`],
        specialForms: [...liveInventory.specialForms, `x-form-${extraForm}`],
      };

      const once = syncCapabilityAtlasProgram(baseProgram, synthetic);
      const twice = syncCapabilityAtlasProgram(once, synthetic);
      expect(twice).toEqual(once);

      const serialized = JSON.stringify(once);
      expect(serialized).toContain(`"value":${synthetic.specialForms.length}`);
      expect(serialized).toContain(`"value":${synthetic.primitives.length}`);
      expect(serialized).toContain("Lion 5-in-1 Kernel Capability Atlas");
    },
    { arbitrary: { runs: 25 } }
  );

  it("produces a formally verified @lionlang/ui program on the live repository with zero violations and exact 5-in-1 form accounting", async () => {
    expect(liveInventory.specialForms.length).toBe(
      liveInventory.functionalFormCount +
        liveInventory.logicFormCount +
        liveInventory.proofAndTemporalFormCount
    );
    expect(liveInventory.coreTotalFiles).toBe(
      liveInventory.coreSourceFiles.length
    );
    expect(liveInventory.coreTotalFiles).toBeGreaterThan(0);
    expect(liveInventory.coreTotalLoc).toBeGreaterThan(0);
    expect(liveInventory.cliCommands.length).toBeGreaterThanOrEqual(10);
    expect(liveInventory.primitives.length).toBeGreaterThanOrEqual(40);
    expect(liveInventory.uiKinds.length).toBeGreaterThan(0);

    const synced = syncCapabilityAtlasProgram(baseProgram, liveInventory);
    expect(synced).toEqual(baseProgram);

    const { verification } = await verifyUiProgram(synced, {
      id: "capability-atlas",
      title: "Lion Capability Atlas",
    });
    expect(verification.hardPassed).toBe(true);
    expect(verification.violations).toEqual([]);
  });

  it.prop(
    "extracts CLI_SUBCOMMAND_REGISTRY commands identically for both quoted and unquoted object keys without policy/spec-targets.json",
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
