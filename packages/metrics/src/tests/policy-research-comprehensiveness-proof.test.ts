import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectResearchComprehensivenessProofAtoms,
  isValidComprehensivenessCounts,
  researchComprehensivenessProofExtension,
  stepRequiresComprehensivenessProof,
} from "../policy/research-comprehensiveness-proof.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const VALID_FRAME = [
  "begin",
  [
    "relation",
    "comprehensiveness_proof",
    ["run", "universe_size", "covered_size", "probe_id"],
    { key: ["run"] },
  ],
  [
    "relation",
    "incomplete_comprehensiveness",
    ["run", "universe_size", "covered_size"],
  ],
  "framed",
];

const VALID_PROOF_FILE = JSON.stringify([
  "begin",
  ["define", "p", ["proof/prove", ["=", 1, 1]]],
  ["define", "c", ["assuming", ["fact"], 1]],
  { valid: ["proof/valid?", "p"], caught: "c" },
]);

const boundIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 500, minimum: -20 })
);
const posIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 200, minimum: 1 })
);

const core = await Effect.runPromise(load(join(REPOSITORY, CORE)));

describe("research-comprehensiveness-proof modular policy invariant", () => {
  it.prop(
    "isValidComprehensivenessCounts holds iff universe > 0 and covered >= universe",
    {
      covered: boundIntArb,
      universe: boundIntArb,
    },
    ({ universe, covered }) => {
      expect(isValidComprehensivenessCounts(universe, covered)).toBe(
        universe > 0 && covered >= universe
      );
    }
  );

  it.prop(
    "stepRequiresComprehensivenessProof enforces cutoff on timestamp-slug steps only",
    {
      slug: identArb,
    },
    ({ slug }) => {
      expect(stepRequiresComprehensivenessProof(`99-${slug}.json`)).toBe(false);
      expect(
        stepRequiresComprehensivenessProof(`20261205-091500-${slug}.json`)
      ).toBe(false);
      expect(
        stepRequiresComprehensivenessProof(`20261205-094500-${slug}.json`)
      ).toBe(true);
      expect(
        stepRequiresComprehensivenessProof(`20261206-000000-${slug}.json`)
      ).toBe(true);
    }
  );

  it.prop(
    "flags missing or invalid comprehensiveness proofs for mandated research runs and accepts valid Lion proofs",
    {
      runSlug: identArb,
      universe: posIntArb,
    },
    ({ runSlug, universe }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-comp-policy-"));
      try {
        mkdirSync(join(dir, "research", "steps"), { recursive: true });
        mkdirSync(join(dir, "research", "probes"), { recursive: true });
        writeFileSync(
          join(dir, "research", "steps", "01-frame.src.json"),
          JSON.stringify(VALID_FRAME),
          "utf8"
        );
        writeFileSync(
          join(dir, "research", "steps", "01-frame.json"),
          JSON.stringify(VALID_FRAME),
          "utf8"
        );
        const stepPath = join(
          dir,
          "research",
          "steps",
          `20261205-120000-${runSlug}-frame.json`
        );
        writeFileSync(
          stepPath,
          JSON.stringify([
            "begin",
            ["fact", ["weighed_in", `cand-${runSlug}`, runSlug]],
            "framed",
          ]),
          "utf8"
        );

        // 1. Missing comprehensiveness_proof must trigger violation
        const missingAtoms = collectResearchComprehensivenessProofAtoms(dir);
        const missingRes = Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({ extraAtoms: missingAtoms })
          )
        );
        expect(
          missingRes.violations.some(
            (v) =>
              v.kind === "research-comprehensiveness-proof-missing" &&
              v.subject === runSlug
          )
        ).toBe(true);

        // 2. Incomplete count (covered = universe - 1) must trigger violation
        const probeRel = `research/probes/${runSlug}-comp.json`;
        writeFileSync(join(dir, probeRel), VALID_PROOF_FILE, "utf8");
        writeFileSync(
          stepPath,
          JSON.stringify([
            "begin",
            [
              "fact",
              ["weighed_in", `cand-${runSlug}`, runSlug],
              [
                "comprehensiveness_proof",
                runSlug,
                universe,
                universe - 1,
                probeRel,
              ],
            ],
            "framed",
          ]),
          "utf8"
        );
        const partialAtoms = collectResearchComprehensivenessProofAtoms(dir);
        const partialRes = Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({ extraAtoms: partialAtoms })
          )
        );
        expect(
          partialRes.violations.some(
            (v) =>
              v.kind === "research-comprehensiveness-proof-missing" &&
              v.subject === runSlug
          )
        ).toBe(true);

        // 3. Complete count + valid Lion proof file (proof/prove + proof/valid? + assuming) passes
        writeFileSync(
          stepPath,
          JSON.stringify([
            "begin",
            [
              "fact",
              ["weighed_in", `cand-${runSlug}`, runSlug],
              [
                "comprehensiveness_proof",
                runSlug,
                universe,
                universe,
                probeRel,
              ],
            ],
            "framed",
          ]),
          "utf8"
        );
        const validAtoms = collectResearchComprehensivenessProofAtoms(dir);
        const validRes = Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({ extraAtoms: validAtoms })
          )
        );
        expect(
          validRes.violations.filter(
            (v) =>
              v.kind === "research-comprehensiveness-proof-missing" ||
              v.kind === "research-comprehensiveness-frame-drift"
          )
        ).toEqual([]);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it("exports a valid PolicyExtensionSpec and passes on the live repository", () => {
    expect(researchComprehensivenessProofExtension.name).toBe(
      "research-comprehensiveness-proof"
    );
    const atoms = collectResearchComprehensivenessProofAtoms(REPOSITORY);
    const res = Effect.runSync(
      evaluateRepoPolicy(core, policyProgram, emptyFacts({ extraAtoms: atoms }))
    );
    expect(
      res.violations.filter(
        (v) =>
          v.kind === "research-comprehensiveness-proof-missing" ||
          v.kind === "research-comprehensiveness-frame-drift"
      )
    ).toEqual([]);
  });
});
