import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  auditCoreBudget,
  type CoreBudgetConfig,
  collectCoreBudgetAtoms,
} from "../policy/core-budget.ts";
import {
  auditCoreLeanMap,
  type CoreLeanMap,
  collectCoreLeanMapAtoms,
  findLeanProofEscape,
  stripLeanComments,
} from "../policy/core-lean-map.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const modNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);
const locArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 450, minimum: 50 }))
);

describe("core-budget and core-lean-map mechanical safeguards", () => {
  it.prop(
    "auditCoreBudget rejects bloat, file-splitting, stale ratchets, and unbacked featureBasis, while accepting Lean-backed new features",
    {
      baseLoc: locArb,
      extraLoc: locArb,
      mod: modNameArb,
    },
    ({ baseLoc, extraLoc, mod }) => {
      const f1 = `${mod}.ts`;
      const f2 = `${mod}-split.ts`;
      const featFile = `${mod}-feat.ts`;
      const cleanBudget: CoreBudgetConfig = {
        maxBundleGzipBytes: 50_000,
        maxCoreFiles: 1,
        maxCoreLoc: baseLoc + 50,
        shrinkStep: 100,
        subsystems: {
          [mod]: { files: [f1], maxFiles: 1, maxLoc: baseLoc + 50 },
        },
      };
      const cleanMap: CoreLeanMap = {
        maxPlumbingFiles: 1,
        modules: {
          [f1]: {
            kind: "lean",
            leanFiles: ["Spec.lean"],
            theorems: ["ok_thm"],
          },
          [featFile]: {
            kind: "lean",
            leanFiles: ["Feat.lean"],
            theorems: ["feat_sound"],
          },
        },
      };

      // Clean baseline passes
      expect(
        auditCoreBudget({
          budget: cleanBudget,
          bundleGzipBytes: 40_000,
          fileLocByName: new Map([[f1, baseLoc]]),
          leanMap: cleanMap,
          projectBasisIds: new Set(["KERNEL.NEW"]),
        })
      ).toEqual([]);

      // 1. Splitting a file to evade the 600-LOC per-file limit is rejected (both unassigned and subsystem/total overflow)
      const splitViolations = auditCoreBudget({
        budget: {
          ...cleanBudget,
          subsystems: {
            [mod]: { files: [f1, f2], maxFiles: 1, maxLoc: baseLoc + 50 },
          },
        },
        bundleGzipBytes: 40_000,
        fileLocByName: new Map([
          [f1, baseLoc],
          [f2, extraLoc],
        ]),
        leanMap: cleanMap,
      });
      expect(
        splitViolations.some(
          (v) =>
            v.kind === "core-budget-exceeded" &&
            v.subject === `subsystem:${mod}:files`
        )
      ).toBe(true);
      expect(
        splitViolations.some(
          (v) =>
            v.kind === "core-budget-exceeded" &&
            v.subject === "@lionlang/core:files"
        )
      ).toBe(true);

      // 2. Bundle gzip overflow is rejected
      const gzipViolations = auditCoreBudget({
        budget: cleanBudget,
        bundleGzipBytes: 50_001,
        fileLocByName: new Map([[f1, baseLoc]]),
      });
      expect(
        gzipViolations.some(
          (v) =>
            v.kind === "core-budget-exceeded" &&
            v.subject === "@lionlang/core:bundle-gzip"
        )
      ).toBe(true);

      // 3. Stale unratcheted budget (>= shrinkStep headroom) is rejected
      const staleViolations = auditCoreBudget({
        budget: {
          ...cleanBudget,
          maxCoreLoc: baseLoc + 150,
          subsystems: {
            [mod]: { files: [f1], maxFiles: 1, maxLoc: baseLoc + 150 },
          },
        },
        fileLocByName: new Map([[f1, baseLoc]]),
      });
      expect(
        staleViolations.some(
          (v) =>
            v.kind === "core-budget-stale-ratchet" &&
            v.subject === "@lionlang/core:loc"
        )
      ).toBe(true);

      // 4. Unassigned file and stale deleted file are rejected
      const missingAssign = auditCoreBudget({
        budget: cleanBudget,
        fileLocByName: new Map([
          [f1, baseLoc],
          [f2, 50],
        ]),
      });
      expect(
        missingAssign.some(
          (v) =>
            v.kind === "core-budget-unassigned" &&
            v.subject === `packages/core/src/${f2}`
        )
      ).toBe(true);
      const staleFile = auditCoreBudget({
        budget: cleanBudget,
        fileLocByName: new Map(),
      });
      expect(
        staleFile.some(
          (v) =>
            v.kind === "core-budget-stale-file" &&
            v.subject === `packages/core/src/${f1}`
        )
      ).toBe(true);

      // 5. Genuinely new Lean-backed feature with valid featureBasis PASSES
      const featureBudget: CoreBudgetConfig = {
        maxBundleGzipBytes: 60_000,
        maxCoreFiles: 2,
        maxCoreLoc: baseLoc + extraLoc + 50,
        shrinkStep: 100,
        subsystems: {
          [mod]: { files: [f1], maxFiles: 1, maxLoc: baseLoc + 50 },
          [`${mod}-new`]: {
            featureBasis: "KERNEL.NEW",
            files: [featFile],
            maxFiles: 1,
            maxLoc: extraLoc + 50,
          },
        },
      };
      expect(
        auditCoreBudget({
          budget: featureBudget,
          bundleGzipBytes: 45_000,
          fileLocByName: new Map([
            [f1, baseLoc],
            [featFile, extraLoc],
          ]),
          leanMap: cleanMap,
          projectBasisIds: new Set(["KERNEL.NEW"]),
        })
      ).toEqual([]);

      // 6. Fake featureBasis ID or plumbing feature module is REJECTED
      const badBasis = auditCoreBudget({
        budget: featureBudget,
        fileLocByName: new Map([
          [f1, baseLoc],
          [featFile, extraLoc],
        ]),
        leanMap: {
          maxPlumbingFiles: 2,
          modules: {
            [f1]: {
              kind: "lean",
              leanFiles: ["Spec.lean"],
              theorems: ["ok_thm"],
            },
            [featFile]: {
              kind: "plumbing",
              reason: "pretending to be plumbing",
            },
          },
        },
        projectBasisIds: new Set(["OTHER.ID"]),
      });
      expect(
        badBasis.filter((v) => v.kind === "core-budget-invalid-feature-basis")
          .length
      ).toBeGreaterThanOrEqual(2);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "auditCoreLeanMap rejects unmapped modules, missing files/theorems, sorry/admit/axiom, stale entries, and plumbing overflow",
    {
      mod: modNameArb,
      thm: modNameArb,
    },
    ({ mod, thm }) => {
      const f = `${mod}.ts`;
      const thmName = `thm_${thm}`;
      const goodLean = `/- /- sorry -/ -/\n-- axiom fake\ntheorem ${thmName} : True := trivial\n`;
      expect(findLeanProofEscape(stripLeanComments(goodLean))).toBeUndefined();

      const validMap: CoreLeanMap = {
        maxPlumbingFiles: 1,
        modules: {
          [f]: { kind: "lean", leanFiles: ["Good.lean"], theorems: [thmName] },
        },
      };
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          leanFileText: new Map([["Good.lean", goodLean]]),
          leanMap: validMap,
        })
      ).toEqual([]);

      // Unmapped module rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f, `unmapped_${f}`],
          leanFileText: new Map([["Good.lean", goodLean]]),
          leanMap: validMap,
        }).some((v) => v.kind === "core-lean-unmapped")
      ).toBe(true);

      // Stale entry rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [],
          leanFileText: new Map([["Good.lean", goodLean]]),
          leanMap: validMap,
        }).some((v) => v.kind === "core-lean-stale-entry")
      ).toBe(true);

      // Missing theorem name rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          leanFileText: new Map([
            ["Good.lean", "theorem other_thm : True := trivial\n"],
          ]),
          leanMap: validMap,
        }).some((v) => v.kind === "core-lean-missing-proof")
      ).toBe(true);

      // sorry, admit, and custom axiom rejected
      for (const badBody of [
        `theorem ${thmName} : True := by sorry\n`,
        `theorem ${thmName} : True := by admit\n`,
        `axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
      ]) {
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            leanFileText: new Map([["Good.lean", badBody]]),
            leanMap: validMap,
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }

      // Plumbing cap overflow rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f, `p2_${f}`],
          leanFileText: new Map(),
          leanMap: {
            maxPlumbingFiles: 1,
            modules: {
              [f]: { kind: "plumbing", reason: "wiring facade one" },
              [`p2_${f}`]: { kind: "plumbing", reason: "wiring facade two" },
            },
          },
        }).some((v) => v.kind === "core-lean-plumbing-exceeded")
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it("Datalog policy rules certify synthetic violations and pass cleanly on the live repository", () => {
    const budgetReport = evaluateRepoPolicy(
      policyProgram,
      emptyFacts({
        extraAtoms: [
          [
            "core_budget_violation",
            ["quote", "core-budget-exceeded"],
            ["quote", "subsystem:datalog:loc"],
            ["quote", "9000 > 5500 LOC"],
          ],
          [
            "core_lean_violation",
            ["quote", "core-lean-missing-proof"],
            ["quote", "packages/core/src/fake.ts"],
            ["quote", 'theorem "missing" not proved'],
          ],
        ],
      })
    );
    const bHit = budgetReport.violations.find(
      (v) => v.kind === "core-budget-exceeded"
    );
    const lHit = budgetReport.violations.find(
      (v) => v.kind === "core-lean-missing-proof"
    );
    expect(bHit?.proofValid).toBe(true);
    expect(lHit?.proofValid).toBe(true);
    expect(bHit && formatPolicyHint(bHit)).toContain("policy/core-budget.json");
    expect(lHit && formatPolicyHint(lHit)).toContain(
      "policy/core-lean-map.json"
    );

    expect(collectCoreBudgetAtoms(REPOSITORY)).toEqual([]);
    expect(collectCoreLeanMapAtoms(REPOSITORY)).toEqual([]);
  });
});
