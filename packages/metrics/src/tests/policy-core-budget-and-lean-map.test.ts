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

      // sorry, sorryAx, admit, modifier/command-prefixed axioms, native_decide, ofReduceBool,
      // trustCompiler, unsafe, @[extern|implemented_by], prime+char, raw strings r#"..."#,
      // guillemets «...», and interpolated strings s!"..." ALL rejected!
      for (const badBody of [
        `theorem ${thmName} : True := by sorry\n`,
        `theorem ${thmName} : False := sorryAx False false\n`,
        `theorem ${thmName} : True := by admit\n`,
        `axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `private axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `protected axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `noncomputable axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `unsafe axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `open Nat in axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `set_option pp.all true in axiom bogus : False\ntheorem ${thmName} : True := trivial\n`,
        `theorem ${thmName} : True := by native_decide\n`,
        `theorem ${thmName} : Bool := Lean.ofReduceBool true\n`,
        `theorem ${thmName} : Bool := Lean.trustCompiler true\n`,
        `unsafe def ${thmName} : Nat := 0\n`,
        `@[extern "c_bogus"] opaque bogus : Nat\ntheorem ${thmName} : True := trivial\n`,
        `@[implemented_by bogusImpl] def f : Nat := 0\ntheorem ${thmName} : True := trivial\n`,
        `theorem ${thmName} : False := let _ := "/-"; sorry -- -/\n`,
        `theorem ${thmName} : False := let _ := '"'; let _ := "/-"; sorry -- -/\n`,
        `def x' (_ : Char) : Nat := 0\ntheorem ${thmName} : False := let _ := x' '"'; let _ := "/-"; sorry -- -/\n`,
        `theorem ${thmName} : False := let _ := r#""/-"#; sorry -- -/\n`,
        `def «/-» : Nat := 0\ntheorem ${thmName} : False := sorry -- -/\n`,
        `theorem ${thmName} : String := s!"{sorry}"\n`,
        `theorem ${thmName} : False := let _ := s!"{let _ := "/-"; 1}"; sorry -- -/\n`,
        // Blocker 4: char literal `'}'`, line comment `-- }`, block comment `/- } -/`, guillemet `«}»`, raw string `r#"}"#`, and nested `s!"{s!"{sorry}"}"` inside `s!"{...}"` MUST NOT smuggle `sorry`!
        `theorem ${thmName} : False := by\n  let _ := s!"{let _ := '}'; let _ := "/-"; 1}"\n  sorry -- -/\n`,
        `theorem ${thmName} : False := by\n  let _ := s!"{\n    -- }\n    let _ := "/-"; 1}"\n  sorry -- -/\n`,
        `theorem ${thmName} : False := by\n  let _ := s!"{/- } -/ let _ := "/-"; 1}"\n  sorry -- -/\n`,
        `def «}» : Nat := 1\ntheorem ${thmName} : False := by\n  let _ := s!"{let _ := «}»; let _ := "/-"; 1}"\n  sorry -- -/\n`,
        `theorem ${thmName} : False := by\n  let _ := s!"{let _ := r#"}"#; let _ := "/-"; 1}"\n  sorry -- -/\n`,
        `theorem ${thmName} : True := by\n  let _ := s!"{s!"{sorry}"}"\n  trivial\n`,
      ]) {
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            leanFileText: new Map([["Good.lean", badBody]]),
            leanMap: validMap,
            replayedLeanFiles: new Set(["Good.lean"]),
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }
      // Valid identifiers with primes, raw strings with comments inside, and safe interpolated strings (including `'}'`, `-- }`, `«}»`) still pass!
      const validTricky = [
        `def x' : Nat := 0`,
        "def «}» : Nat := 1",
        `def s1 : String := r#"/- sorry -/"#`,
        `def s2 : String := s!"hello {1 + 2} -- axiom"`,
        `def s3 : String := s!"{let _ := '}'; let _ := «}»; -- }\n 1}"`,
        `theorem ${thmName} : True := trivial`,
        "",
      ].join("\n");
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          leanFileText: new Map([["Good.lean", validTricky]]),
          leanMap: validMap,
          replayedLeanFiles: new Set(["Good.lean"]),
        })
      ).toEqual([]);

      // Unreplayed Lean file rejected
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          leanFileText: new Map([["Good.lean", goodLean]]),
          leanMap: validMap,
          replayedLeanFiles: new Set(),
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

      // Round-2 Blocker 3: zero-hash raw string, non-ASCII/non-BMP ident primes, non-BMP char literal,
      // macro-quoted `q!"{"`, spaced/commented `s!`, standalone `attribute [extern/implemented_by]`,
      // `debug.skipKernelTC`, and unclosed block comment MUST all be rejected!
      const b3Escapes: readonly string[] = [
        `theorem ${thm} : False :=\n  let _ := r"\\"\n  sorry\ndef y := '"'`,
        `def α' (_ : Char) : Nat := 0\ntheorem ${thm} : False :=\n  let _ := α' '"'\n  sorry\ndef y := '"'`,
        `def 𝕏' (_ : Char) : Nat := 0\ntheorem ${thm} : False :=\n  let _ := 𝕏' '"'\n  sorry\ndef y := '"'`,
        `theorem ${thm} : False :=\n  let _ := ('😀','"')\n  sorry\ndef y := '"'`,
        `local macro "q!" s:str : term => pure s\ntheorem ${thm} : False :=\n  let _ := q!"{"\n  sorry\ndef y := "}"`,
        `theorem ${thm} : False :=\n  let _ := s! "{sorry}"\n  trivial`,
        `theorem ${thm} : False :=\n  let _ := s! /- c -/ "{sorry}"\n  trivial`,
        `def badImpl : Nat := 1\ndef fn0 : Nat := 0\nattribute [implemented_by badImpl] fn0\ntheorem ${thm} : True := trivial`,
        `opaque bogusFn : Nat\nattribute [extern "c_bogus"] bogusFn\ntheorem ${thm} : True := trivial`,
        `set_option debug.skipKernelTC true\ntheorem ${thm} : True := trivial`,
        `theorem ${thm} : True := trivial\n/- unclosed`,
      ];
      for (const src of b3Escapes) {
        expect(
          auditCoreLeanMap({
            coreFiles: [f],
            leanFileText: new Map([["Spec.lean", src]]),
            leanMap: {
              maxPlumbingFiles: 0,
              modules: {
                [f]: {
                  kind: "lean",
                  leanFiles: ["Spec.lean"],
                  theorems: [thm],
                },
              },
            },
            replayedLeanFiles: new Set(["Spec.lean"]),
          }).some((v) => v.kind === "core-lean-missing-proof")
        ).toBe(true);
      }

      // Plumbing cap overflow & omitted/non-finite numeric caps rejected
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
      expect(
        auditCoreLeanMap({
          coreFiles: [f],
          leanFileText: new Map(),
          leanMap: {
            modules: { [f]: { kind: "plumbing", reason: "wiring facade one" } },
          } as unknown as CoreLeanMap,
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

      // Un-gated or commented-out `.lean` references in `.mjs` MUST NOT count as replayed!
      mkdirSync(join(tmpRoot, ".lion", "proofs", "kernel-v2"), {
        recursive: true,
      });
      mkdirSync(join(tmpRoot, "policy"), { recursive: true });
      writeFileSync(
        join(tmpRoot, ".lion", "proofs", "kernel-v2", "Fake.lean"),
        "theorem ok_fake : True := trivial\n"
      );
      writeFileSync(
        join(tmpRoot, ".lion", "proofs", "kernel-v2", "orphan.mjs"),
        '// Fake.lean\nconsole.log("Fake.lean");\n'
      );
      writeFileSync(
        join(tmpRoot, ".lion", "proofs", "kernel-v2", "replay.mjs"),
        '// Fake.lean\n/* Fake.lean */\nconsole.log("no real replay");\n'
      );
      writeFileSync(
        join(tmpRoot, "policy", "core-lean-map.json"),
        JSON.stringify({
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
        })
      );
      const replayAtoms = collectCoreLeanMapAtoms(
        tmpRoot
      ) as readonly (readonly [
        string,
        readonly [string, string],
        readonly [string, string],
        readonly [string, string],
      ])[];
      expect(
        replayAtoms.some(
          (a) =>
            a[1]?.[1] === "core-lean-missing-proof" &&
            String(a[3]?.[1]).includes("not compiled")
        )
      ).toBe(true);
      // Round-2 Blocker 3 JS bypasses: regex with quote, template interpolation comment, and invalid syntax MUST NOT credit Fake.lean
      for (const badJs of [
        'const re = /"/;\n// Fake.lean\nconst end = "ok";\n',
        `const s = \`\${/* Fake.lean */ "ok"}\`;\n`,
        'const broken = ("Fake.lean";\n',
      ]) {
        writeFileSync(
          join(tmpRoot, ".lion", "proofs", "kernel-v2", "replay.mjs"),
          badJs
        );
        expect(collectCoreLeanMapAtoms(tmpRoot).length).toBeGreaterThan(0);
      }
      // Positive control: uncommented reference in a LOCAL_GATES harness (`replay.mjs`) passes
      writeFileSync(
        join(tmpRoot, ".lion", "proofs", "kernel-v2", "replay.mjs"),
        'const file = "Fake.lean";\nconsole.log(file);\n'
      );
      expect(collectCoreLeanMapAtoms(tmpRoot)).toEqual([]);
    } finally {
      rmSync(tmpRoot, { force: true, recursive: true });
    }
  });
});
