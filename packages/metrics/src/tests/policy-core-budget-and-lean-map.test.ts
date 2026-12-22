import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  auditCoreBudget,
  type CoreBudgetConfig,
  collectCoreBudgetAtoms,
  collectCoreFileLocs,
} from "../policy/core-budget.ts";
import {
  AUDIT_ENV_REL,
  auditCoreLeanMap,
  type CoreLeanMap,
  type CoreLeanReceipt,
  collectCoreLeanMapAtoms,
  LEAN_MAP_REL,
  RECEIPT_REL,
  VERIFIER_REL,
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
    "auditCoreLeanMap rejects unmapped/stale modules, missing/unreplayed/forged receipts, stale SHA-256 digests, ungated verifier, non-thm symbols, forbidden axioms, unauthorized Classical.choice, and plumbing overflow",
    {
      mod: modNameArb,
      thm: modNameArb,
    },
    ({ mod, thm }) => {
      const f = `${mod}.ts`;
      const thmName = `thm_${thm}`;
      const goodLeanRel = ".lion/proofs/kernel-v2/Good.lean";
      const depLeanRel = ".lion/proofs/unified/Core.lean";
      const validMap: CoreLeanMap = {
        maxPlumbingFiles: 1,
        modules: {
          [f]: { kind: "lean", leanFiles: ["Good.lean"], theorems: [thmName] },
        },
      };
      const goodHashes = new Map<string, string>([
        [AUDIT_ENV_REL, "h_audit"],
        [VERIFIER_REL, "h_verifier"],
        [LEAN_MAP_REL, "h_map"],
        [goodLeanRel, "h_good"],
        [depLeanRel, "h_dep"],
      ]);
      const mkReceipt = (
        overrides: Partial<CoreLeanReceipt> = {}
      ): CoreLeanReceipt => ({
        forgeTestRejected: true,
        formatVersion: 1,
        inputs: Object.fromEntries(goodHashes),
        leanVersion: "4.21.0",
        replayed: true,
        selfTestVectors: 20,
        verified: {
          "Good.lean": {
            module: "Good",
            theorems: {
              [thmName]: {
                axioms: ["propext", "Quot.sound"],
                fullName: `Lion.KernelV2.Good.${thmName}`,
                kind: "thm",
              },
            },
          },
        },
        zeroChoiceModules: ["StratifiedEgdWfs.lean"],
        ...overrides,
      });

      // Valid receipt passes cleanly
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          fileHashes: goodHashes,
          leanMap: validMap,
          receipt: mkReceipt(),
          verifierGated: true,
        })
      ).toEqual([]);

      // Unmapped module rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f, `unmapped_${f}`],
          fileHashes: goodHashes,
          leanMap: validMap,
          receipt: mkReceipt(),
          verifierGated: true,
        }).some((v) => v.kind === "core-lean-unmapped")
      ).toBe(true);

      // Stale entry rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [],
          fileHashes: goodHashes,
          leanMap: validMap,
          receipt: mkReceipt(),
          verifierGated: true,
        }).some((v) => v.kind === "core-lean-stale-entry")
      ).toBe(true);

      // Ungated verifier rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          fileHashes: goodHashes,
          leanMap: validMap,
          receipt: mkReceipt(),
          verifierGated: false,
        }).some((v) => v.kind === "core-lean-missing-proof")
      ).toBe(true);

      // Missing, unreplayed, non-forge-tested, wrong Lean version, or low-vector receipts rejected
      for (const badReceipt of [
        undefined,
        mkReceipt({ replayed: false }),
        mkReceipt({ forgeTestRejected: false }),
        mkReceipt({ formatVersion: 0 }),
        mkReceipt({ leanVersion: "4.20.0" }),
        mkReceipt({ selfTestVectors: 19 }),
      ]) {
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            fileHashes: goodHashes,
            leanMap: validMap,
            receipt: badReceipt,
            verifierGated: true,
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }

      // Stale SHA-256 on any tracked input (cited .lean, transitive dep, verifier, audit_env, or map) rejected
      for (const mutatedPath of [
        goodLeanRel,
        depLeanRel,
        AUDIT_ENV_REL,
        VERIFIER_REL,
        LEAN_MAP_REL,
      ]) {
        const badHashes = new Map(goodHashes);
        badHashes.set(mutatedPath, "tampered_sha256");
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            fileHashes: badHashes,
            leanMap: validMap,
            receipt: mkReceipt(),
            verifierGated: true,
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }

      // Missing theorem, missing `theorems` map, non-`thm` symbol kind, empty `fullName`, or malformed `axioms` rejected
      for (const badVerified of [
        { "Good.lean": { module: "Good", theorems: {} } },
        {
          "Good.lean": {
            module: "Good",
            theorems: undefined as unknown as Record<
              string,
              {
                readonly axioms: readonly string[];
                readonly fullName: string;
                readonly kind: string;
              }
            >,
          },
        },
        {
          "Good.lean": {
            module: "Good",
            theorems: {
              [thmName]: {
                axioms: [],
                fullName: `Lion.KernelV2.Good.${thmName}`,
                kind: "def",
              },
            },
          },
        },
        {
          "Good.lean": {
            module: "Good",
            theorems: {
              [thmName]: {
                axioms: [],
                fullName: "",
                kind: "thm",
              },
            },
          },
        },
        {
          "Good.lean": {
            module: "Good",
            theorems: {
              [thmName]: {
                axioms: undefined as unknown as readonly string[],
                fullName: `Lion.KernelV2.Good.${thmName}`,
                kind: "thm",
              },
            },
          },
        },
      ]) {
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            fileHashes: goodHashes,
            leanMap: validMap,
            receipt: mkReceipt({ verified: badVerified }),
            verifierGated: true,
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }

      // Forbidden axioms (`sorryAx`, `Lean.ofReduceBool`, `Lean.ofReduceNat`, `Lean.trustCompiler`, custom) rejected
      for (const badAx of [
        "sorryAx",
        "Lean.ofReduceBool",
        "Lean.ofReduceNat",
        "Lean.trustCompiler",
        "secret_bogus",
      ]) {
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            fileHashes: goodHashes,
            leanMap: validMap,
            receipt: mkReceipt({
              verified: {
                "Good.lean": {
                  module: "Good",
                  theorems: {
                    [thmName]: {
                      axioms: ["propext", badAx],
                      fullName: `Lion.KernelV2.Good.${thmName}`,
                      kind: "thm",
                    },
                  },
                },
              },
            }),
            verifierGated: true,
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }

      // `Classical.choice` strictly forbidden on zero-choice modules (`StratifiedEgdWfs.lean`)
      const zcRel = ".lion/proofs/kernel-v2/StratifiedEgdWfs.lean";
      const zcHashes = new Map(goodHashes);
      zcHashes.set(zcRel, "h_zc");
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          fileHashes: zcHashes,
          leanMap: {
            maxPlumbingFiles: 0,
            modules: {
              [f]: {
                kind: "lean",
                leanFiles: ["StratifiedEgdWfs.lean"],
                theorems: [thmName],
              },
            },
          },
          receipt: mkReceipt({
            inputs: Object.fromEntries(zcHashes),
            verified: {
              "StratifiedEgdWfs.lean": {
                module: "StratifiedEgdWfs",
                theorems: {
                  [thmName]: {
                    axioms: ["propext", "Classical.choice"],
                    fullName: `Lion.KernelV2.StratifiedEgdWfs.${thmName}`,
                    kind: "thm",
                  },
                },
              },
            },
          }),
          verifierGated: true,
        }).some((v) => v.kind === "core-lean-missing-proof")
      ).toBe(true);

      // Non-positive shrinkStep / maxBundleGzipBytes rejected by auditCoreBudget
      for (const badBudget of [
        {
          maxBundleGzipBytes: 50_000,
          maxCoreFiles: 1,
          maxCoreLoc: 200,
          shrinkStep: 0,
          subsystems: { core: { files: [f], maxFiles: 1, maxLoc: 200 } },
        },
        {
          maxBundleGzipBytes: 0,
          maxCoreFiles: 1,
          maxCoreLoc: 200,
          shrinkStep: 50,
          subsystems: { core: { files: [f], maxFiles: 1, maxLoc: 200 } },
        },
      ]) {
        expect(
          auditCoreBudget({
            budget: badBudget,
            fileLocByName: new Map([[f, 180]]),
          }).some((v) => v.kind === "core-budget-exceeded")
        ).toBe(true);
      }

      // Plumbing cap overflow & omitted/non-finite numeric caps rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f, `p2_${f}`],
          fileHashes: goodHashes,
          leanMap: {
            maxPlumbingFiles: 1,
            modules: {
              [f]: { kind: "plumbing", reason: "wiring facade one" },
              [`p2_${f}`]: { kind: "plumbing", reason: "wiring facade two" },
            },
          },
          receipt: mkReceipt(),
          verifierGated: true,
        }).some((v) => v.kind === "core-lean-plumbing-exceeded")
      ).toBe(true);
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          fileHashes: goodHashes,
          leanMap: {
            modules: { [f]: { kind: "plumbing", reason: "wiring facade one" } },
          } as unknown as CoreLeanMap,
          receipt: mkReceipt(),
          verifierGated: true,
        }).some((v) => v.kind === "core-lean-plumbing-exceeded")
      ).toBe(true);
      const omittedBudgetViolations = auditCoreBudget({
        budget: {
          maxBundleGzipBytes: 50_000,
          shrinkStep: 50,
          subsystems: { core: { files: [f] } },
        } as unknown as CoreBudgetConfig,
        fileLocByName: new Map([[f, 999_999]]),
      });
      expect(
        omittedBudgetViolations.filter((v) => v.kind === "core-budget-exceeded")
          .length
      ).toBe(4);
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

    // Recursive packages/core/src/<subdir>/<file>.ts detection prevents nested-subdir bypass
    const tmpRoot = mkdtempSync(join(tmpdir(), "lion-nested-core-"));
    try {
      mkdirSync(join(tmpRoot, "packages", "core", "src", "sub", "tests"), {
        recursive: true,
      });
      mkdirSync(join(tmpRoot, "packages", "core", "src", "tests"), {
        recursive: true,
      });
      writeFileSync(
        join(tmpRoot, "packages", "core", "src", "a.ts"),
        "export const a = 1;\n"
      );
      writeFileSync(
        join(tmpRoot, "packages", "core", "src", "sub", "sneaky.ts"),
        "export const b = 2;\n"
      );
      writeFileSync(
        join(tmpRoot, "packages", "core", "src", "sub", "view.tsx"),
        "export const v = 3;\n"
      );
      writeFileSync(
        join(tmpRoot, "packages", "core", "src", "sub", "tests", "hidden.ts"),
        "export const h = 4;\n"
      );
      writeFileSync(
        join(tmpRoot, "packages", "core", "src", "tests", "ignored.test.ts"),
        "export const c = 3;\n"
      );
      writeFileSync(join(tmpRoot, "outside.ts"), "export const o = 5;\n");
      symlinkSync(
        join(tmpRoot, "outside.ts"),
        join(tmpRoot, "packages", "core", "src", "linked.ts")
      );
      symlinkSync(
        join(tmpRoot, "packages", "core", "src", "sub"),
        join(tmpRoot, "packages", "core", "src", "sub", "loop")
      );
      const found = [...collectCoreFileLocs(tmpRoot).keys()].sort();
      expect(found).toEqual([
        "a.ts",
        "linked.ts",
        "sub/sneaky.ts",
        "sub/tests/hidden.ts",
        "sub/view.tsx",
      ]);

      // Missing or tampered kernel replay receipt MUST be rejected on disk!
      mkdirSync(join(tmpRoot, ".lion", "proofs", "kernel-v2"), {
        recursive: true,
      });
      mkdirSync(join(tmpRoot, "policy"), { recursive: true });
      const fakeLeanSrc = "theorem ok_fake : True := trivial\n";
      const auditStub = "-- stub\n";
      const verifierStub = "// stub\n";
      const mapJson = JSON.stringify({
        maxPlumbingFiles: 4,
        modules: {
          "a.ts": {
            kind: "lean",
            leanFiles: ["Fake.lean"],
            theorems: ["ok_fake"],
          },
          "linked.ts": { kind: "plumbing", reason: "test symlink stub" },
          "sub/sneaky.ts": { kind: "plumbing", reason: "test stub" },
          "sub/tests/hidden.ts": {
            kind: "plumbing",
            reason: "test nested tests stub",
          },
          "sub/view.tsx": { kind: "plumbing", reason: "test stub 2" },
        },
      });
      const sha = (s: string) => createHash("sha256").update(s).digest("hex");
      writeFileSync(
        join(tmpRoot, ".lion", "proofs", "kernel-v2", "Fake.lean"),
        fakeLeanSrc
      );
      writeFileSync(join(tmpRoot, AUDIT_ENV_REL), auditStub);
      writeFileSync(join(tmpRoot, VERIFIER_REL), verifierStub);
      writeFileSync(join(tmpRoot, LEAN_MAP_REL), mapJson);
      expect(collectCoreLeanMapAtoms(tmpRoot).length).toBeGreaterThan(0);

      // Valid SHA-256 kernel receipt passes; modifying Fake.lean immediately invalidates it
      const receipt: CoreLeanReceipt = {
        forgeTestRejected: true,
        formatVersion: 1,
        inputs: {
          [AUDIT_ENV_REL]: sha(auditStub),
          [LEAN_MAP_REL]: sha(mapJson),
          [VERIFIER_REL]: sha(verifierStub),
          ".lion/proofs/kernel-v2/Fake.lean": sha(fakeLeanSrc),
        },
        leanVersion: "4.21.0",
        replayed: true,
        selfTestVectors: 20,
        verified: {
          "Fake.lean": {
            module: "Fake",
            theorems: {
              ok_fake: {
                axioms: [],
                fullName: "Fake.ok_fake",
                kind: "thm",
              },
            },
          },
        },
        zeroChoiceModules: [],
      };
      writeFileSync(join(tmpRoot, RECEIPT_REL), JSON.stringify(receipt));
      expect(collectCoreLeanMapAtoms(tmpRoot)).toEqual([]);
      writeFileSync(
        join(tmpRoot, ".lion", "proofs", "kernel-v2", "Fake.lean"),
        "theorem ok_fake : False := sorry\n"
      );
      expect(collectCoreLeanMapAtoms(tmpRoot).length).toBeGreaterThan(0);
    } finally {
      rmSync(tmpRoot, { force: true, recursive: true });
    }
  });
});
